import { moments } from '../statistics/moments';
import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export interface LeastSquaresResult {
    /** One row per predictor, one column per right-hand side. Valid only for a full-rank system. */
    coefficients: GpuMatrix;
    /** Scalar u32. A one flags a degenerate pivot after column scaling. */
    rankDeficient: GpuMatrix;
    /** When centered, one row of column means in [X, Y] order. */
    mean?: GpuMatrix;
    /** When centered, one intercept per response. */
    intercept?: GpuMatrix;
}

/** Modified Gram-Schmidt with the right-hand sides projected alongside the predictors. */
export async function leastSquares(
    gpu: GpuWorkspace,
    input: GpuMatrix,
    target: GpuMatrix,
    center: boolean,
    alpha: number,
) {
    if (!Number.isFinite(Math.fround(alpha)) || alpha < 0 || (alpha > 0 && !Math.fround(alpha)))
        throw new RangeError('Expected a finite nonnegative f32 alpha.');
    let rows = input.rows;
    const p = input.cols;
    const q = target.cols;
    if (input.kind !== 'f32' || target.kind !== 'f32' || target.rows !== rows || (!alpha && rows < p + Number(center)))
        throw new Error('Expected aligned f32 inputs with enough rows for all predictors.');
    const width = p + q;
    const augmented = await gpu.map({
        inputs: [input, target],
        rows,
        cols: width,
        body: `
        if(col>=${p}u){return x1[row*${q}u+col-${p}u];}
        return x0[row*${p}u+col];`,
    });
    let mean: GpuMatrix | undefined;
    let values: GpuMatrix, scale: GpuMatrix;
    if (center) {
        const stats = await moments(gpu, augmented);
        mean = stats.mean;
        values = stats.centered;
        scale = stats.standardDeviation;
        gpu.release(stats.variance);
        gpu.release(augmented);
    } else {
        values = augmented;
        const squares = await gpu.map({ inputs: [input], rows, cols: p, body: 'return x0[i]*x0[i];' });
        const ms = await gpu.reduce(squares, 'mean');
        scale = await gpu.map({ inputs: [ms], rows: 1, cols: p, body: 'return sqrt(x0[i]);' });
        gpu.release(squares);
        gpu.release(ms);
    }
    // Ridge is ordinary least squares on [X; sqrt(alpha) I] and [Y; 0].
    // Center the observations first so the intercept stays unpenalized.
    if (alpha > 0) {
        const penalty = alpha.toExponential();
        const padded = await gpu.map({
            inputs: [values],
            rows: rows + p,
            cols: width,
            body: `if(row<${rows}u){return x0[i];}
                return select(0.0,sqrt(${penalty}),row-${rows}u==col);`,
        });
        const adjusted = await gpu.map({
            inputs: [scale],
            rows: 1,
            cols: p,
            body: `return sqrt((${rows}.0*x0[i]*x0[i]+${penalty})/${rows + p}.0);`,
        });
        gpu.release(values);
        gpu.release(scale);
        values = padded;
        scale = adjusted;
        rows += p;
    }
    let residual = await gpu.map({
        inputs: [values, scale],
        rows,
        cols: width,
        body: `
        if(col>=${p}u){return x0[i];}
        return x0[i]/select(x1[col],1.0,x1[col]==0.0);`,
    });
    gpu.release(values);

    // Each pivot depends on the previous one. The projections, inner products
    // and residual updates within a pivot are parallel over the full matrix.
    const factors = [];
    for (let j = 0; j < p; j++) {
        const products = await gpu.map({
            inputs: [residual],
            rows,
            cols: width,
            body: `
            return x0[i]*x0[row*${width}u+${j}u];`,
        });
        const dots = await gpu.reduce(products, 'mean');
        gpu.release(products);
        const factor = await gpu.map({
            inputs: [dots],
            rows: 1,
            cols: width,
            body: `
            let norm2=x0[${j}u];
            if(col==${j}u){return norm2;}
            return x0[col]/max(norm2,1e-10);`,
        });
        gpu.release(dots);
        factors.push(factor);
        const next = await gpu.map({
            inputs: [residual, factor],
            rows,
            cols: width,
            body: `
            if(col<=${j}u){return x0[i];}
            return x0[i]-x0[row*${width}u+${j}u]*x1[col];`,
        });
        gpu.release(residual);
        residual = next;
    }
    gpu.release(residual);

    // Back substitute all right-hand sides together. The final row accumulates rank status.
    let solution = await gpu.zeros(p + 1, q);
    for (let j = p - 1; j >= 0; j--) {
        const terms = await gpu.map({
            inputs: [solution, factors[j]],
            rows: p,
            cols: q,
            body: `return select(0.0,x0[i]*x1[row],row>${j}u);`,
        });
        const sum = await gpu.reduce(terms, 'sum');
        const next = await gpu.map({
            inputs: [solution, factors[j], sum],
            rows: p + 1,
            cols: q,
            body: `
            if(row==${p}u){return max(x0[i],select(0.0,1.0,x1[${j}u]<=1e-10));}
            if(row==${j}u){return x1[${p}u+col]-x2[col];}
            return x0[i];`,
        });
        for (const tmp of [terms, sum, solution, factors[j]]) gpu.release(tmp);
        solution = next;
    }
    const coefficients = await gpu.map({
        inputs: [solution, scale],
        rows: p,
        cols: q,
        body: 'return x0[i]/select(x1[row],1.0,x1[row]==0.0);',
    });
    const rankDeficient = await gpu.map({
        inputs: [solution],
        rows: 1,
        cols: 1,
        kind: 'u32',
        body: `return u32(x0[${p * q}u]);`,
    });
    let intercept: GpuMatrix | undefined;
    if (mean) {
        // Keep the two parts separate through the dot products to avoid cancellation.
        const terms = await gpu.map({
            inputs: [coefficients, mean],
            rows: p,
            cols: 2 * q,
            body: `return x0[row*${q}u+col%${q}u]*x1[(col/${q}u)*${width}u+row];`,
        });
        const sum = await gpu.reduce(terms, 'sum');
        intercept = await gpu.map({
            inputs: [mean, sum],
            rows: 1,
            cols: q,
            body: `return (x0[${p}u+col]-x1[col])+(x0[${width + p}u+col]-x1[${q}u+col]);`,
        });
    }
    return { coefficients, rankDeficient, mean, intercept };
}
