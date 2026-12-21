import { AutkComputeEngine, type GpuMatrix } from '../../src';
import reference from './moran-reference.json';
import { taxiCells, adjacentCells } from '../../../gallery/src/autk-compute/taxi-cells';
import csv from '../../../gallery/public/data/manhattan-taxi-trips.csv?raw';

function close(actual: unknown, expected: number, tolerance = 1e-6) {
    if (!(Math.abs(Number(actual) - expected) <= tolerance)) throw new Error(`Expected ${expected}, got ${actual}`);
}

export async function runWebGpuCases() {
    const { seed, permutations, chain, taxi } = reference;
    const engine = new AutkComputeEngine();
    const collection = taxiCells(csv);
    const observations = [];
    for (const diagonal of [false, true]) {
        const neighbors = adjacentCells(collection, diagonal);
        for (const attr of ['fare', 'minutes'] as const) {
            const key = `${attr}${diagonal ? 8 : 4}` as const;
            const ref = taxi[key];
            close(collection.features.length, ref.n);
            close([...neighbors.values()].filter((ids) => !ids.length).length, ref.islands);
            close(
                [...neighbors.values()].reduce((s, ids) => s + ids.length, 0),
                ref.edges,
            );
            const { metrics } = await engine.run({
                algorithm: 'moran-i',
                collection,
                attributes: [attr],
                weights: { neighbors },
                parameters: { seed, permutations },
            });
            close(metrics.moranI, ref.moranI);
            close(metrics.pValue, ref.pValue);
            close(metrics.expected, -1 / (ref.n - 1));
            observations.push({ key, ...metrics });
        }
    }
    const small = await engine.workspace(async (gpu) => {
        const input = await gpu.upload([1, 2, 3, 4]);
        const weights = {
            offsets: await gpu.upload(new Uint32Array([0, 1, 3, 5, 6])),
            indices: await gpu.upload(new Uint32Array([1, 0, 2, 1, 3, 2])),
            values: await gpu.upload([1, 0.5, 0.5, 0.5, 0.5, 1]),
        };
        const test = async (alternative: string, n = permutations) => {
            const bytes = gpu.readbacks.bytesRead;
            const { metrics } = await gpu.run({
                algorithm: 'moran-i',
                input,
                weights,
                parameters: { seed, permutations: n, alternative },
            });
            close(gpu.readbacks.bytesRead - bytes, 4);
            close((await gpu.read(metrics!.moranI as GpuMatrix))[0], chain.moranI);
            if (!n) {
                if ('pValue' in metrics!) throw new Error('Unexpected permutation inference');
                return 0;
            }
            return (await gpu.read(metrics!.pValue as GpuMatrix))[0];
        };
        await test('greater', 0);
        const p = await test('greater');
        close(p, chain.pValue);
        close(p, reference.exactChainProbability, 0.01);
        close(await test('less'), 1);
        close(await test('two-sided'), chain.pValue);
        close(await test('greater', 1), 0.5);
        return p;
    });
    return { passed: ['moran-pysal-taxi-grid', 'moran-permutation-tails-and-transfers'], observations, small };
}
