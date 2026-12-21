import type { GpuMatrix, GpuWorkspace } from '../../workspace';
import jacobi from './shaders/symmetric-eigen.wgsl?raw';

export interface SymmetricEigenResult {
    /** One row of eigenvalues in descending order. */
    values: GpuMatrix;
    /** Corresponding orthonormal columns. */
    vectors: GpuMatrix;
}

export async function symmetricEigen(gpu: GpuWorkspace, matrix: GpuMatrix): Promise<SymmetricEigenResult> {
    const n = matrix.cols;
    if (matrix.kind !== 'f32' || matrix.rows !== n || n > 128)
        throw new Error('Expected a square f32 matrix with at most 128 columns.');
    const a = await gpu.map({
        inputs: [matrix],
        rows: n,
        cols: n,
        body: `return x0[min(row,col)*${n}u+max(row,col)];`,
    });
    const v = await gpu.map({ inputs: [], rows: n, cols: n, body: 'return select(0.0,1.0,row==col);' });
    if (n > 1) await gpu.pass({ shader: jacobi.replace('__WIDTH__', String(n)), bindings: [a, v], workgroups: 1 });
    const diagonal = await gpu.map({ inputs: [a], rows: 1, cols: n, body: `return x0[i*${n + 1}u];` });
    const order = await gpu.topK(diagonal, { k: n });
    const values = await gpu.gather(diagonal, order, 'columns');
    // Fix each sign using the first loading of maximum magnitude.
    const signs = await gpu.map({
        inputs: [v],
        rows: 1,
        cols: n,
        body: `
        var peak=0.0;
        for(var r=0u;r<${n}u;r++){
            let x=x0[r*${n}u+col];
            if(abs(x)>abs(peak)){peak=x;}
        }
        return select(1.0,-1.0,peak<0.0);`,
    });
    const vectors = await gpu.map({
        inputs: [v, order, signs],
        rows: n,
        cols: n,
        body: `
        let source=x1[col];
        return x0[row*${n}u+source]*x2[source];`,
    });
    return { values, vectors };
}
