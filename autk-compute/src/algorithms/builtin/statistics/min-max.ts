import type { GpuAlgorithmDefinition } from '../../../index';

export const minMax: GpuAlgorithmDefinition = {
    name: 'min-max',
    independentPredictions: true,
    translation: { fields: ['min', 'max'] },
    outputWidth: 'input',
    defaultColumns: (paths) => paths.map((p) => p + '_scaled'),
    async fitSummary(_gpu, { min, max }) {
        return { min, max };
    },
    validateModel({ min, max }, width) {
        if (min?.length !== width || max?.length !== width || min.some((x, i) => x > max[i]))
            throw new Error('Invalid min-max bounds.');
    },
    async execute({ gpu, input, gpuFitted, fitted, requested }) {
        const { cols } = input;
        const bound = (op: 'min' | 'max') =>
            gpuFitted?.[op] ?? (fitted ? gpu.upload(Float32Array.from(fitted[op]), cols) : gpu.reduce(input, op));
        const model = { min: await bound('min'), max: await bound('max') };
        const output =
            requested?.output === false
                ? undefined
                : await gpu.mapRows({
                      inputs: [input],
                      constants: [model.min, model.max],
                      cols,
                      body: `let span=c1[col]-c0[col];
            return (x0[col]-c0[col])/select(span,1.0,span==0.0);`,
                  });
        return { model, output };
    },
};
