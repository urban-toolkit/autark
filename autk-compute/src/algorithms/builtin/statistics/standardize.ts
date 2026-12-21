import type { GpuMatrix, GpuAlgorithmDefinition } from '../../../index';

export const standardize: GpuAlgorithmDefinition = {
    name: 'standardize',
    outputWidth: 'input',
    defaultColumns: (paths) => paths.map((p) => p + '_z'),
    validateModel(data, width) {
        if (data.mean?.length !== width || data.scale?.length !== width || data.scale.some((s) => Math.fround(s) <= 0))
            throw new Error('Invalid standardization model.');
    },
    async execute({ gpu, input, fitted, gpuFitted, requested }) {
        const { rows, cols } = input;
        let mean: GpuMatrix, centered: GpuMatrix, scale: GpuMatrix;
        if (gpuFitted) {
            ({ mean, scale } = gpuFitted);
            centered = await gpu.center(input, mean);
        } else if (fitted) {
            mean = await gpu.upload(fitted.mean, cols);
            scale = await gpu.upload(Float32Array.from(fitted.scale), cols);
            centered = await gpu.center(input, mean);
        } else {
            const stats = await gpu.moments(input);
            mean = stats.mean;
            centered = stats.centered;
            scale = await gpu.map({
                inputs: [stats.standardDeviation],
                rows: 1,
                cols,
                body: 'return select(x0[i],1.0,x0[i]==0.0);',
            });
        }
        const output =
            requested?.output === false
                ? undefined
                : await gpu.map({ inputs: [centered, scale], rows, cols, body: 'return x0[i]/x1[col];' });
        return { output, model: { mean, scale } };
    },
};
