import type { GpuAlgorithmDefinition } from '../../../index';

function paths(single: boolean): GpuAlgorithmDefinition {
    return {
        name: single ? 'shortest-path' : 'multi-source-shortest-path',
        inputs: ['source'],
        outputWidth: 1,
        featureReferences: ['predecessor'],
        supportsFit: false,
        defaultColumns: () => ['distance'],
        defaultWeightNormalization: 'none',
        async execute({ gpu, input, weights }) {
            if (!weights) throw new Error('Shortest paths require a graph of edge costs.');
            const { distance, predecessor } = await gpu.shortestPaths(input, weights, { single });
            return { output: distance, references: { predecessor } };
        },
    };
}

export const shortestPath = paths(true);
export const multiSourceShortestPath = paths(false);
