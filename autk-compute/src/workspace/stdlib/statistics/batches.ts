import { moments } from './moments';
import type { GpuMatrix, GpuWorkspace } from '../../workspace';
export interface GpuStatistics {
    count: number;
    min: GpuMatrix;
    max: GpuMatrix;
    /** One mean per input column. */
    mean: GpuMatrix;
    variance: GpuMatrix;
    standardDeviation: GpuMatrix;
}

/** Leave room for centering, squared deviations and other matrices of the same size. */
export function batchRows(cols: number, maxBytes: number, requested?: number) {
    if (!Number.isSafeInteger(cols) || cols < 1 || cols * 4 > maxBytes)
        throw new RangeError('A single row must fit GPU storage.');
    if (requested !== undefined && (!Number.isSafeInteger(requested) || requested < 1))
        throw new RangeError('Expected a positive integer batchSize.');
    const budget = Math.min(16 * 1024 ** 2, maxBytes);
    return Math.min(requested ?? Infinity, Math.max(1, Math.floor(budget / (4 * cols))));
}

export async function summarize(gpu: GpuWorkspace, input: GpuMatrix): Promise<GpuStatistics> {
    const { mean, centered, variance, standardDeviation } = await moments(gpu, input);
    gpu.release(centered);
    return {
        count: input.rows,
        min: await gpu.reduce(input, 'min'),
        max: await gpu.reduce(input, 'max'),
        mean,
        variance,
        standardDeviation,
    };
}

interface PartialStats {
    count: number;
    values: GpuMatrix;
}

// Pairwise population variance, including the between-batch sum of squares.
// Keep a balanced stack on the device so neither the row matrix nor an array
// of all batch summaries needs to fit in one binding.
async function merge(gpu: GpuWorkspace, a: PartialStats, b: PartialStats) {
    const count = a.count + b.count;
    const { cols } = a.values;
    const weights = await gpu.upload(new Float32Array([a.count / count, b.count / count]));
    // Round the combined mean in a separate pass. The residuals relative
    // to that rounded value retain sub-ULP variation in large coordinates.
    const rounded = await gpu.map({
        inputs: [a.values, b.values, weights],
        rows: 1,
        cols,
        body: `
        let j=2u*${cols}u+col;
        return x0[j]+(x1[j]-x0[j])*x2[1];`,
    });
    const residual = await gpu.map({
        inputs: [a.values, b.values, rounded],
        rows: 2,
        cols,
        body: `
        let j=2u*${cols}u+col;
        return select(x0[j],x1[j],row==1u)-x2[col];`,
    });
    const values = await gpu.map({
        inputs: [a.values, b.values, weights, rounded, residual],
        rows: 5,
        cols,
        body: `
        if(row==0u){return min(x0[i],x1[i]);}
        if(row==1u){return max(x0[i],x1[i]);}
        let k=4u*${cols}u+col;
        let left=x4[col]+x0[k];
        let right=x4[${cols}u+col]+x1[k];
        let d=right-left;
        if(row==2u){return x3[col];}
        if(row==4u){return left*x2[0]+right*x2[1];}
        return x2[0]*x0[i]+x2[1]*x1[i]+d*d*x2[0]*x2[1];`,
    });
    for (const m of [a.values, b.values, weights, rounded, residual]) gpu.release(m);
    return { values, count };
}

export async function summarizeBatches(
    gpu: GpuWorkspace,
    batches: Iterable<Float32Array> | AsyncIterable<Float32Array>,
    cols: number,
) {
    const stack: PartialStats[] = [];
    let i = 0;
    for await (const data of batches) {
        if (!(data instanceof Float32Array) || !data.length || data.length % cols)
            throw new RangeError('Expected complete nonempty rows.');
        const input = await gpu.upload(data, cols);
        const { count, min, max, mean, variance, standardDeviation } = await summarize(gpu, input);
        gpu.release(input);
        const values = await gpu.map({
            inputs: [min, max, mean, variance],
            rows: 5,
            cols,
            body: `
            if(row==0u){return x0[col];}
            if(row==1u){return x1[col];}
            if(row==2u){return x2[col];}
            if(row==4u){return x2[${cols}u+col];}
            return x3[col];`,
        });
        for (const m of [min, max, mean, variance, standardDeviation]) gpu.release(m);
        let next = { count, values };
        for (let n = ++i; n % 2 === 0; n /= 2) next = await merge(gpu, stack.pop()!, next);
        stack.push(next);
    }
    if (!stack.length) throw new RangeError('Expected at least one batch.');
    let result = stack.pop()!;
    while (stack.length) result = await merge(gpu, stack.pop()!, result);
    const get = (row: number) =>
        gpu.map({ inputs: [result.values], rows: 1, cols, body: `return x0[${row * cols}u+col];` });
    const variance = await get(3);
    const mean = await gpu.map({
        inputs: [result.values],
        rows: 2,
        cols,
        body: `return x0[(2u+2u*row)*${cols}u+col];`,
    });
    return {
        count: result.count,
        min: await get(0),
        max: await get(1),
        mean,
        variance,
        standardDeviation: await gpu.map({ inputs: [variance], rows: 1, cols, body: 'return sqrt(x0[i]);' }),
    };
}
