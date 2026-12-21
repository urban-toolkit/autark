import type { AlgorithmParameters, GpuAlgorithmDefinition } from '../../../index';

function count(width: number, parameters: AlgorithmParameters) {
    const { components: k = Math.min(width, 2) } = parameters;
    if (typeof k !== 'number' || !Number.isInteger(k) || k < 1 || k > width)
        throw new Error('Expected components between one and the input width.');
    return k;
}

/** Project centered observations onto the leading axes of the sample covariance. */
export const pca: GpuAlgorithmDefinition = {
    name: 'pca',
    independentPredictions: true,
    translation: { fields: ['mean'] },
    outputWidth: count,
    defaultColumns(paths, parameters = {}) {
        return Array.from({ length: count(paths.length, parameters) }, (_, i) => 'pc' + (i + 1));
    },
    validateModel(data, width, parameters) {
        const k = count(width, parameters);
        if (
            data.mean?.length !== width ||
            data.components?.length !== width * k ||
            data.explainedVariance?.length !== k ||
            data.explainedVarianceRatio?.length !== k ||
            data.explainedVariance.some((v) => v < 0) ||
            data.explainedVarianceRatio.some((v) => v < 0 || v > 1)
        )
            throw new Error('Invalid PCA model.');
    },
    async execute({ gpu, input, parameters, requested, gpuFitted, fitted }) {
        const { cols } = input;
        const k = count(cols, parameters);
        if (gpuFitted || fitted) {
            const mean = gpuFitted?.mean ?? (await gpu.upload(fitted!.mean, cols));
            const axes = gpuFitted?.components ?? (await gpu.upload(Float32Array.from(fitted!.components), k));
            return { output: await gpu.multiply(await gpu.center(input, mean), axes) };
        }
        if (input.rows < 2) throw new Error('PCA requires at least two observations.');
        const { mean, centered } = await gpu.moments(input);
        const covariance = await gpu.covariance(centered, { centered: true });
        const { values, vectors } = await gpu.symmetricEigen(covariance);
        const components =
            k === cols
                ? vectors
                : await gpu.map({
                      inputs: [vectors],
                      rows: cols,
                      cols: k,
                      body: `return x0[row*${cols}u+col];`,
                  });
        const output = requested?.output === false ? undefined : await gpu.multiply(centered, components);
        if (requested?.model === false) return { output };
        const explainedVariance = await gpu.map({ inputs: [values], rows: 1, cols: k, body: 'return max(0.0,x0[i]);' });
        const total = await gpu.reduce(await gpu.transpose(values), 'sum');
        const explainedVarianceRatio = await gpu.map({
            inputs: [explainedVariance, total],
            rows: 1,
            cols: k,
            body: 'if(x1[0]<=0.0){return 0.0;} return min(1.0,x0[i]/x1[0]);',
        });
        return { output, model: { mean, components, explainedVariance, explainedVarianceRatio } };
    },
};
