import type { GpuAlgorithmDefinition } from '../../../index';

export interface ColumnStatistics {
    count: number;
    min: number;
    max: number;
    mean: number;
    variance: number;
    standardDeviation: number;
}

export const descriptiveStatistics: GpuAlgorithmDefinition = {
    name: 'descriptive-statistics',
    outputWidth: 0,
    async execute({ gpu, input }) {
        const { mean, centered, variance, standardDeviation } = await gpu.moments(input);
        gpu.release(centered);
        return {
            summary: {
                count: input.rows,
                min: await gpu.reduce(input, 'min'),
                max: await gpu.reduce(input, 'max'),
                mean,
                variance,
                standardDeviation,
            },
        };
    },
};
