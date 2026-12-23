import type { AlgorithmParameters, GpuAlgorithmDefinition } from '../../../index';

function neighbors({ k = 5 }: AlgorithmParameters) {
    if (typeof k !== 'number' || !Number.isSafeInteger(k) || k < 1)
        throw new RangeError('Expected a positive integer k.');
    return k;
}

// The training set is the learned state. Only the neighborhood reduction differs.
function knn(name: string, reduction: 'mean' | 'mode'): GpuAlgorithmDefinition {
    return {
        name,
        independentPredictions: neighbors,
        translation: { fields: ['samples'], ...(reduction === 'mean' && { response: 'targets' }) },
        outputWidth: 1,
        requiresTarget: true,
        validateParameters: neighbors,
        validateModel({ samples, targets }, width, parameters) {
            if (!targets || targets.length < neighbors(parameters) || samples?.length !== targets.length * width)
                throw new Error('Invalid KNN model dimensions or k.');
        },
        async execute({ gpu, input, target, parameters, fitted, gpuFitted, requested }) {
            const k = neighbors(parameters);
            const samples =
                gpuFitted?.samples ??
                (fitted ? await gpu.upload(Float32Array.from(fitted.samples), input.cols) : input);
            const targets =
                gpuFitted?.targets ?? (fitted ? await gpu.upload(Float32Array.from(fitted.targets)) : target);
            if (!targets || samples.cols !== input.cols || targets.rows !== samples.rows || targets.cols !== 1)
                throw new Error('Expected one target per KNN training row.');
            if (k > samples.rows) throw new RangeError('k exceeds the number of training rows.');
            const model = requested?.model === false ? undefined : { samples, targets };
            if (requested?.output === false) return { model };
            const indices = await gpu.nearestNeighbors(input, { reference: samples, k });
            const output = await gpu.neighborReduce(targets, indices, reduction);
            return { output, model };
        },
    };
}

export const knnRegression = knn('knn-regression', 'mean');
export const knnClassification = knn('knn-classification', 'mode');
