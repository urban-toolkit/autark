import type { AlgorithmParameters, GpuAlgorithmDefinition } from '../../../index';

function bandwidth({ bandwidth = 1 }: AlgorithmParameters) {
    if (typeof bandwidth !== 'number' || !Number.isFinite(bandwidth) || bandwidth <= 0)
        throw new RangeError('Expected positive bandwidth.');
    return bandwidth;
}

export const kde: GpuAlgorithmDefinition = {
    name: 'kde',
    independentPredictions: true,
    translation: { fields: ['samples'] },
    outputWidth: 1,
    validateParameters: bandwidth,
    validateModel({ samples }, width) {
        if (!samples?.length || samples.length % width) throw new Error('Invalid KDE sample matrix.');
    },
    async execute({ gpu, input, parameters, gpuFitted, fitted, requested }) {
        const samples =
            gpuFitted?.samples ?? (fitted ? await gpu.upload(Float32Array.from(fitted.samples), input.cols) : input);
        const model = requested?.model === false ? undefined : { samples };
        const output =
            requested?.output === false ? undefined : await gpu.kernelDensity(input, samples, bandwidth(parameters));
        return { model, output };
    },
};
