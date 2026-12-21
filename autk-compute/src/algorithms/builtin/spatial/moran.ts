import type {
    AlgorithmParameters,
    GpuAlgorithmDefinition,
    GpuAlgorithmResult,
    GpuMatrix,
    GpuWorkspace,
    GpuSpatialWeights,
} from '../../../index';

function options({ permutations = 0, seed = 0, alternative = 'greater' }: AlgorithmParameters) {
    // Include the observed assignment in an exactly representable f32 count.
    if (
        typeof permutations !== 'number' ||
        !Number.isInteger(permutations) ||
        permutations < 0 ||
        permutations >= 2 ** 24
    )
        throw new RangeError('Expected an integer permutation count from 0 through 16777215.');
    if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)
        throw new RangeError('Expected an unsigned 32-bit seed.');
    if (alternative !== 'greater' && alternative !== 'less' && alternative !== 'two-sided')
        throw new Error('Expected greater, less or two-sided.');
    return { permutations, seed, alternative };
}

// Each column holds one assignment of the same observations to the fixed graph.
// Permuting rows leaves the population variance and the total edge weight unchanged.
async function statistic(
    gpu: GpuWorkspace,
    z: GpuMatrix,
    weights: GpuSpatialWeights,
    variance: GpuMatrix,
    total: GpuMatrix,
) {
    const lag = await gpu.spatialLag(z, weights);
    const products = await gpu.map({
        inputs: [z, lag],
        rows: z.rows,
        cols: z.cols,
        body: 'return x0[i]*x1[i];',
    });
    gpu.release(lag);
    const numerator = await gpu.reduce(products, 'sum');
    gpu.release(products);
    const result = await gpu.map({
        inputs: [numerator, variance, total],
        rows: 1,
        cols: z.cols,
        body: 'return (x0[i]/x2[0])/x1[0];',
    });
    gpu.release(numerator);
    return result;
}

/** Global Moran's I. Rows with no neighbors have zero lag and remain in n. */
export const moranI: GpuAlgorithmDefinition = {
    name: 'moran-i',
    inputs: ['value'],
    translation: { fields: [] },
    outputWidth: 0,
    validateParameters: options,
    async execute({ gpu, input, weights, parameters }): Promise<GpuAlgorithmResult> {
        if (!weights) throw new Error('Moran’s I requires spatial weights. Supply k or neighbors.');
        if (input.rows < 2 || input.cols !== 1)
            throw new Error('Moran’s I requires one value per site and at least two sites.');
        const { permutations, seed, alternative } = options(parameters);
        const { centered, variance } = await gpu.moments(input);
        if (!((await gpu.read(variance))[0] > 0)) throw new Error('Moran’s I is undefined for a constant attribute.');
        const total = await gpu.reduce(weights.values, 'sum');
        const moranI = await statistic(gpu, centered, weights, variance, total);
        if (!permutations) return { metrics: { moranI } };

        const rows = input.rows;
        const expected = -1 / (rows - 1);
        const score = (x: string) =>
            alternative === 'two-sided'
                ? `abs(${x} - (${expected.toExponential()}))`
                : alternative === 'less'
                  ? `-${x}`
                  : x;
        // Bound scratch storage. Stream numbers stay independent of batch boundaries.
        const batch = Math.max(1, Math.min(512, Math.floor(2 ** 20 / rows)));
        let extreme = await gpu.zeros(1);
        for (let stream = 0; stream < permutations; stream += batch) {
            const cols = Math.min(batch, permutations - stream);
            const order = await gpu.permutation(rows, { seed, stream, count: cols });
            const shuffled = await gpu.map({ inputs: [centered, order], rows, cols, body: 'return x0[x1[i]];' });
            gpu.release(order);
            const simulated = await statistic(gpu, shuffled, weights, variance, total);
            gpu.release(shuffled);
            const next = await gpu.map({
                inputs: [extreme, simulated, moranI],
                rows: 1,
                cols: 1,
                body: `
                    var count=x0[0];
                    let observed=${score('x2[0]')};
                    let tolerance=1e-6 * max(1.0,abs(observed));
                    for(var j=0u;j<${cols}u;j++){
                        count+=select(0.0,1.0,${score('x1[j]')}>=observed-tolerance);
                    }
                    return count;`,
            });
            gpu.release(extreme);
            gpu.release(simulated);
            extreme = next;
        }
        const pValue = await gpu.map({
            inputs: [extreme],
            rows: 1,
            cols: 1,
            body: `return (x0[0]+1.0)/${permutations + 1}.0;`,
        });
        return { metrics: { moranI, pValue, permutations, seed, expected } };
    },
};
