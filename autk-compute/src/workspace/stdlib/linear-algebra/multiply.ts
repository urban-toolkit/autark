import type { GpuWorkspace, GpuMatrix } from '../../workspace';

export function multiply(gpu: GpuWorkspace, a: GpuMatrix, b: GpuMatrix) {
    if (a.kind !== 'f32' || b.kind !== 'f32' || a.cols !== b.rows) throw new Error('Expected compatible f32 matrices.');
    return gpu.map({
        inputs: [a, b],
        rows: a.rows,
        cols: b.cols,
        body: `
        var sum=0.0;
        for(var k=0u;k<${a.cols}u;k++){sum+=x0[row*${a.cols}u+k]*x1[k*${b.cols}u+col];}
        return sum;`,
    });
}
