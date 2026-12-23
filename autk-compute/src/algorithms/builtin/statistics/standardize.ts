import type { GpuMatrix, GpuAlgorithmDefinition, GpuWorkspace } from '../../../index';

function scaleFor(gpu: GpuWorkspace, deviation: GpuMatrix) {
    return gpu.map({
        inputs: [deviation],
        rows: 1,
        cols: deviation.cols,
        body: 'return select(x0[i],1.0,x0[i]==0.0);',
    });
}

export const standardize: GpuAlgorithmDefinition = {
    name: 'standardize',
    independentPredictions: true,
    translation: { fields: ['mean'] },
    outputWidth: 'input',
    defaultColumns: (paths) => paths.map((p) => p + '_z'),
    async fitSummary(gpu, { mean, standardDeviation }) {
        return { mean, scale: await scaleFor(gpu, standardDeviation) };
    },
    validateModel(data, width) {
        if (data.mean?.length !== width || data.scale?.length !== width || data.scale.some((s) => Math.fround(s) <= 0))
            throw new Error('Invalid standardization model.');
    },
    async execute({ gpu, input, fitted, gpuFitted, requested }) {
        const { cols } = input;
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
            scale = await scaleFor(gpu, stats.standardDeviation);
        }
        const output =
            requested?.output === false
                ? undefined
                : await gpu.mapRows({ inputs: [centered], constants: [scale], cols, body: 'return x0[col]/c0[col];' });
        return { output, model: { mean, scale } };
    },
};
