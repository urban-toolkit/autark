import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export interface ColumnMoments {
    /** One row with one mean per input column. */
    mean: GpuMatrix;
    centered: GpuMatrix;
    variance: GpuMatrix;
    standardDeviation: GpuMatrix;
}

// The second row is private storage. Use separate passes so fast-math cannot
// round the correction away before subtracting a large offset.
export async function shiftColumns(
    gpu: GpuWorkspace,
    input: GpuMatrix,
    mean: GpuMatrix,
    offset: number,
    inverse: boolean,
    residual?: GpuMatrix,
) {
    const { rows, cols } = input;
    const shift = (values: GpuMatrix, start: number) =>
        gpu.map({
            inputs: [values, mean],
            rows,
            cols,
            body: `return x0[i]${inverse ? '+' : '-'}x1[${start}u+col];`,
        });
    if (mean.rows === 1) return shift(input, offset);
    const delta = residual ?? (await shift(input, inverse ? mean.cols + offset : offset));
    const result = await shift(delta, inverse ? offset : mean.cols + offset);
    gpu.release(delta);
    return result;
}

/** Center before squaring to avoid subtracting nearly equal raw moments. */
export async function moments(gpu: GpuWorkspace, input: GpuMatrix): Promise<ColumnMoments> {
    if (input.kind !== 'f32') throw new Error('Expected f32 observations.');
    const { rows, cols } = input;
    const first = await gpu.map({ inputs: [input], rows: 1, cols, body: 'return x0[col];' });
    const shifted = await gpu.map({ inputs: [input, first], rows, cols, body: 'return x0[i]-x1[col];' });
    const offset = await gpu.reduce(shifted, 'mean');
    const rounded = await gpu.map({ inputs: [first, offset], rows: 1, cols, body: 'return x0[col]+x1[col];' });
    gpu.release(first);
    gpu.release(shifted);
    gpu.release(offset);
    const residual = await gpu.map({ inputs: [input, rounded], rows, cols, body: 'return x0[i]-x1[col];' });
    const correction = await gpu.reduce(residual, 'mean');
    const mean = await gpu.map({
        inputs: [rounded, correction],
        rows: 2,
        cols,
        body: 'return select(x0[col],x1[col],row==1u);',
    });
    gpu.release(rounded);
    gpu.release(correction);
    const centered = await shiftColumns(gpu, input, mean, 0, false, residual);
    const squares = await gpu.map({ inputs: [centered], rows, cols, body: 'return x0[i]*x0[i];' });
    const variance = await gpu.reduce(squares, 'mean');
    gpu.release(squares);
    const deviation = await gpu.map({ inputs: [variance], rows: 1, cols, body: 'return sqrt(x0[i]);' });
    return { mean, centered, variance, standardDeviation: deviation };
}
