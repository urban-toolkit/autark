import type { GpuAlgorithmDefinition } from '../../../index';

export const correlationMatrix: GpuAlgorithmDefinition = {
    name: 'correlation-matrix',
    outputWidth: 0,
    async execute({ gpu, input }) {
        return { matrices: { correlation: await gpu.correlation(input) } };
    },
};
