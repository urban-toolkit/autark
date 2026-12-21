import type { GpuAlgorithmDefinition } from '../../../index';

export const correlationMatrix: GpuAlgorithmDefinition = {
    name: 'correlation-matrix',
    translation: { fields: [] },
    outputWidth: 0,
    async execute({ gpu, input }) {
        return { matrices: { correlation: await gpu.correlation(input) } };
    },
};
