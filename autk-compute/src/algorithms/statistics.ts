import type { GpuMatrix, GpuWorkspace } from '../runtime/workspace';
import type { AlgorithmDefinition } from './registry';

export interface ColumnStatistics {
    count: number;
    min: number;
    max: number;
    mean: number;
    variance: number;
    standardDeviation: number;
}

// Keep the rounded mean and its residual in separate rows. Only combine them
// when exporting a summary or a portable model to JavaScript numbers.
export async function readMeans(gpu: GpuWorkspace, mean: GpuMatrix) {
    const data = await gpu.read(mean);
    return Array.from({ length: mean.cols }, (_, i) => data[i] + data[i + mean.cols]);
}

export function uploadMeans(gpu: GpuWorkspace, values: readonly number[]) {
    const data = new Float32Array(values.length * 2);
    data.set(values);
    values.forEach((value, i) => (data[values.length + i] = value - data[i]));
    return gpu.upload(data, values.length);
}

// A separate dispatch prevents fast-math reassociation from rounding the
// two components back to one f32 before subtraction.
export async function center(gpu: GpuWorkspace, input: GpuMatrix, mean: GpuMatrix, residual?: GpuMatrix) {
    const { rows, cols } = input;
    const delta = residual ?? (await gpu.map({ inputs: [input, mean], rows, cols, body: 'return x0[i]-x1[col];' }));
    const result = await gpu.map({ inputs: [delta, mean], rows, cols, body: `return x0[i]-x1[${mean.cols}u+col];` });
    gpu.release(delta);
    return result;
}

/** Center before squaring to avoid subtracting nearly equal raw moments. */
export async function moments(gpu: GpuWorkspace, input: GpuMatrix) {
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
    const centered = await center(gpu, input, mean, residual);
    const squares = await gpu.map({ inputs: [centered], rows, cols, body: 'return x0[i]*x0[i];' });
    const variance = await gpu.reduce(squares, 'mean');
    gpu.release(squares);
    const deviation = await gpu.map({ inputs: [variance], rows: 1, cols, body: 'return sqrt(x0[i]);' });
    return { mean, centered, variance, deviation };
}

export const descriptiveStatistics: AlgorithmDefinition = {
    name: 'descriptive-statistics',
    async execute({ gpu, input, attributes }) {
        const { mean, centered, variance, deviation } = await moments(gpu, input);
        gpu.release(centered);
        const fields = [await gpu.reduce(input, 'min'), await gpu.reduce(input, 'max'), variance, deviation];
        const [min, max, varp, sd, avg] = await Promise.all([
            ...fields.map((field) => gpu.read(field)),
            readMeans(gpu, mean),
        ]);
        const statistics = Object.fromEntries(
            attributes.map((key, i) => [
                key,
                {
                    count: input.rows,
                    min: min[i],
                    max: max[i],
                    mean: avg[i],
                    variance: varp[i],
                    standardDeviation: sd[i],
                },
            ]),
        );
        return { statistics };
    },
};

export const standardize: AlgorithmDefinition = {
    name: 'standardize',
    defaultColumns: (paths) => paths.map((p) => p + '_z'),
    validateModel(data, width) {
        if (data.mean?.length !== width || data.scale?.length !== width || data.scale.some((s) => s <= 0))
            throw new Error('Invalid standardization model.');
    },
    async execute({ gpu, input, fitted }) {
        const { rows, cols } = input;
        let mean: GpuMatrix, centered: GpuMatrix, scale: GpuMatrix;
        if (fitted) {
            mean = await uploadMeans(gpu, fitted.mean);
            scale = await gpu.upload(Float32Array.from(fitted.scale), cols);
            centered = await center(gpu, input, mean);
        } else {
            const stats = await moments(gpu, input);
            mean = stats.mean;
            centered = stats.centered;
            scale = await gpu.map({
                inputs: [stats.deviation],
                rows: 1,
                cols,
                body: 'return select(x0[i],1.0,x0[i]==0.0);',
            });
        }
        const output = await gpu.map({ inputs: [centered, scale], rows, cols, body: 'return x0[i]/x1[col];' });
        return { output, model: { mean: await readMeans(gpu, mean), scale: Array.from(await gpu.read(scale)) } };
    },
};
