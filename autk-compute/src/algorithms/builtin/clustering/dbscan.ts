import type { AlgorithmParameters, GpuAlgorithmDefinition } from '../../../index';

function options({ eps = 0.5, minSamples = 5 }: AlgorithmParameters) {
    if (typeof eps !== 'number' || eps <= 0 || !Number.isFinite(Math.fround(eps * eps)))
        throw new RangeError('Expected a positive eps with finite f32 square.');
    if (typeof minSamples !== 'number' || !Number.isSafeInteger(minSamples) || minSamples < 1)
        throw new RangeError('Expected a positive integer minSamples.');
    return { eps, minSamples };
}

/** Density connectivity is defined only between core points. A border point
 * touching several components belongs to the first one in input order. */
export const dbscan: GpuAlgorithmDefinition = {
    name: 'dbscan',
    translation: { fields: [] },
    outputWidth: 1,
    supportsFit: false,
    validateParameters: options,
    async execute({ gpu, input, parameters }) {
        const { eps, minSamples } = options(parameters);
        const { rows } = input;
        if (minSamples > rows) return { output: await gpu.map({ inputs: [], rows, cols: 1, body: 'return -1.0;' }) };
        const graph = await gpu.radiusNeighbors(input, { radius: eps });
        const degree = await gpu.degree(graph);
        // Radius search omits self. DBSCAN includes self in minSamples.
        const core = await gpu.map({
            inputs: [degree],
            rows,
            cols: 1,
            kind: 'u32',
            body: `return u32(x0[row]>=${minSamples - 1}u);`,
        });
        const labels = await gpu.connectedComponents(graph, { mask: core });
        if (minSamples === 1) return { output: labels };
        const border = await gpu.neighborReduce(labels, graph, 'min', { mask: core, empty: -1 });
        const output = await gpu.map({
            inputs: [core, labels, border],
            rows,
            cols: 1,
            body: 'return select(x2[row],x1[row],x0[row]!=0u);',
        });
        return { output };
    },
};
