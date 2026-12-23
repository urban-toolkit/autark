import { getFeatureIds } from '@urban-toolkit/autk-core';
import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { GpuWorkspace, type GpuMatrix } from '../../../../../src';
import { taxiCells, adjacentCells } from '../../../../../../gallery/src/autk-compute/taxi-cells';
import csv from '../../../../../../gallery/public/data/manhattan-taxi-trips.csv?raw';
import reference from '../../../../fixtures/moran-reference.json';

function chain(n: number) {
    const collection = {
        type: 'FeatureCollection' as const,
        features: Array.from({ length: n }, (_, i) => ({
            type: 'Feature' as const,
            autkId: i + 1,
            geometry: null,
            properties: { fare: i % 2 },
        })),
    };
    const ids = getFeatureIds(collection);
    const neighbors = new Map(ids.map((id, i) => [id, [ids[i - 1], ids[i + 1]].filter(v => v !== undefined)]));
    // Every neighbor has the opposite centered value. All rows sum to one.
    return { collection, neighbors, expected: -1 };
}

async function runWebGpuCases() {
    const taxi = taxiCells(csv);
    const results: Array<{ n: number; permutations: number; medianMs: number; statistic: number; pValue?: number }> =
        [];
    for (const { collection, neighbors, expected } of [
        { collection: taxi, neighbors: adjacentCells(taxi, false), expected: reference.taxi.fare4.moranI },
        chain(1024),
        chain(8192),
        chain(32768),
    ]) {
        await GpuWorkspace.run(async (gpu) => {
            const values = await gpu.upload(collection.features.map((f) => f.properties.fare));
            const weights = await gpu.spatialWeights({ collection, neighbors });
            for (const permutations of [0, 99, 999]) {
                const times = [];
                let statistic = 0,
                    pValue = 0;
                for (let i = 0; i < 6; i++) {
                    const start = gpu.readbacks.bytesRead;
                    const t = performance.now();
                    const { metrics } = await gpu.run({
                        algorithm: 'moran-i',
                        input: values,
                        weights,
                        parameters: { permutations, seed: reference.seed },
                    });
                    if (gpu.readbacks.bytesRead - start !== 4) throw new Error('Unexpected readback');
                    const observed = metrics!.moranI as GpuMatrix;
                    const probability = metrics!.pValue as GpuMatrix | undefined;
                    statistic = (await gpu.read(observed))[0];
                    if (probability) pValue = (await gpu.read(probability))[0];
                    if (i) times.push(performance.now() - t);
                    if (
                        !(Math.abs(statistic - expected) < 1e-6) ||
                        (permutations && !(Math.abs(pValue - (expected < 0 ? 1 : 1 / (1 + permutations))) < 1e-6))
                    )
                        throw new Error('Reference mismatch');
                    gpu.release(observed);
                    if (probability) gpu.release(probability);
                }
                results.push({
                    n: values.rows,
                    permutations,
                    medianMs: +times.sort((a, b) => a - b)[2].toFixed(2),
                    statistic,
                    pValue: permutations ? pValue : undefined,
                });
            }
        });
    }
    return results;
}

test('moran benchmark', gpuCase(runWebGpuCases), 600_000);
