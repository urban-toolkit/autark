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
    translation: { fields: [] },
    outputWidth: 0,
    fitSummary: 'statistics',
    async execute({ gpu, input }) {
        return { summary: await gpu.summarize(input) };
    },
};
