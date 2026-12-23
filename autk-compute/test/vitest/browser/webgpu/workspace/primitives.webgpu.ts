import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
// Exercise only exports that are available to third-party algorithm authors.
import { AutkComputeEngine, ComputeModel, registerAlgorithm, unregisterAlgorithm, type GpuMatrix } from '../../../../../src';

function close(values: ArrayLike<number>, expected: number[], tolerance = 0) {
    if (values.length !== expected.length || expected.some((x, i) => !(Math.abs(values[i] - x) <= tolerance)))
        throw new Error(JSON.stringify({ actual: Array.from(values), expected, tolerance }));
}

async function rejects(run: () => Promise<unknown>, expected: RegExp) {
    try {
        await run();
    } catch (error) {
        if (expected.test(String(error))) return;
        throw error;
    }
    throw new Error('Missing validation for ' + expected);
}

async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    await engine.workspace(async (gpu) => {
        const data = new Float32Array([1e7, 2, 1e7 + 1, 4, 1e7 + 1, 6]);
        const input = await gpu.upload(data, 2);
        const stats = await gpu.moments(input);
        const replay = await gpu.center(input, await gpu.upload([1e7 + 2 / 3, 4], 2));
        const query = await gpu.upload(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0]), 2);
        const neighbors = await gpu.nearestNeighbors(query, { k: 3 });
        const distances = await gpu.squaredDistances(query, query, neighbors);
        const nearest = await gpu.nearestNeighbors(query);
        const rows = await gpu.gather(query, nearest);
        const scores = await gpu.upload(new Float32Array([2, 2, -3, 4, 5, -4, 4, 4]), 4);
        const winners = await gpu.topK(scores, { k: 3 });
        const losers = await gpu.topK(scores, { k: 1, order: 'asc' });
        const x = await gpu.upload(new Float32Array([1, 0, 0, 1, 1, 1, 2, -1]), 2);
        const y = await gpu.upload(new Float32Array([2, 4, -1, 3, 1, 7, 5, 5]), 2);
        const fit = await gpu.leastSquares(x, y);
        const prediction = await gpu.multiply(x, fit.coefficients);
        const shifted = await gpu.map({ inputs: [y], rows: 4, cols: 2, body: 'return x0[i]+7.0;' });
        const centered = await gpu.leastSquares(x, shifted, { center: true });
        const singular = await gpu.leastSquares(await gpu.upload(new Float32Array([1, 2, 2, 4, 3, 6, 4, 8]), 2), y);
        if (gpu.readbacks.reads !== 0) throw new Error('Unexpected intermediate readback.');
        close([stats.mean.rows, stats.mean.cols], [1, 2]);
        const saved = await gpu.read(stats.mean);
        close(saved, [1e7 + 2 / 3, 4], 1e-7);
        const restored = await gpu.upload(saved, saved.length);
        close(await gpu.read(await gpu.center(input, restored)), [-2 / 3, -2, 1 / 3, 0, 1 / 3, 2], 1e-6);
        close(await gpu.read(await gpu.uncenter(stats.centered, stats.mean)), [...data]);
        const length = await gpu.map({
            inputs: [stats.mean],
            rows: 1,
            cols: 1,
            kind: 'u32',
            body: 'return arrayLength(&x0);',
        });
        close(await gpu.read(length), [2]);
        close(
            await gpu.read(await gpu.center(input, await gpu.upload(new Float32Array([1e7, 4]), 2))),
            [0, -2, 1, 0, 1, 2],
        );
        close(await gpu.read(centered.intercept), [7, 7], 1e-5);
        await rejects(() => gpu.center(input, stats.mean, 1), /mean/);
        close(await gpu.read(stats.variance), [2 / 9, 8 / 3], 1e-6);
        close(await gpu.read(stats.standardDeviation), [Math.sqrt(2 / 9), Math.sqrt(8 / 3)], 1e-6);
        for (const matrix of [stats.centered, replay])
            close(await gpu.read(matrix), [-2 / 3, -2, 1 / 3, 0, 1 / 3, 2], 1e-6);
        close(await gpu.read(neighbors), [3, 1, 2, 0, 3, 2, 0, 3, 1, 0, 1, 2]);
        close(await gpu.read(distances), [0, 1, 1, 1, 1, 2, 1, 1, 2, 0, 1, 1]);
        close(await gpu.read(nearest), [3, 0, 0, 0]);
        close(await gpu.read(rows), Array(8).fill(0));
        close(await gpu.read(winners), [3, 0, 1, 0, 2, 3]);
        close(await gpu.read(await gpu.gather(scores, winners, 'columns')), [4, 2, 2, 5, 4, 4]);
        close(await gpu.read(await gpu.gather(nearest, neighbors)), [0, 0, 0, 3, 0, 0, 3, 0, 0, 3, 0, 0]);
        close(await gpu.read(losers), [2, 1]);
        close(await gpu.read(fit.rankDeficient), [0]);
        close(await gpu.read(singular.rankDeficient), [1]);
        close(await gpu.read(fit.coefficients), [2, 4, -1, 3], 1e-5);
        close(await gpu.read(prediction), [2, 4, -1, 3, 1, 7, 5, 5], 1e-5);
        close(await gpu.read(centered.coefficients), [2, 4, -1, 3], 1e-5);
        close(await gpu.read(centered.mean), [1, 0.25, 8.75, 11.75], 1e-6);
        const invalid = await gpu.upload(new Uint32Array([4, 2, 1, 0]));
        close(await gpu.read(await gpu.gather(nearest, invalid)), [0, 0, 0, 3]);
        close(await gpu.read(await gpu.squaredDistances(query, query, invalid)), [3.4028234663852886e38, 2, 2, 0]);
        await rejects(() => gpu.nearestNeighbors(query, { k: 4 }), /eligible/);
        await rejects(() => gpu.nearestNeighbors(query, { reference: scores }), /equal width/);
        await rejects(() => gpu.topK(scores, { k: 0 }), /eligible/);
        await rejects(() => gpu.moments(nearest), /f32/);
        await rejects(() => gpu.center(query, nearest), /mean/);
        await rejects(() => gpu.leastSquares(query, input), /aligned/);
        await engine.workspace((other) => rejects(() => other.nearestNeighbors(query), /foreign/));
        gpu.release(x);
        await rejects(() => gpu.leastSquares(x, y), /Released/);
    });

    // Use a CPU sort as an independent reference, including duplicates, ties and a partial workgroup.
    await engine.workspace(async (gpu) => {
        const points = Array.from({ length: 137 }, (_, i) => [i % 7, (i * 5) % 11, (i * 17) % 13]);
        const candidates = points.slice(0, 71);
        const inputs = await gpu.upload(new Float32Array(points.flat()), 3);
        const reference = await gpu.upload(new Float32Array(candidates.flat()), 3);
        const expected = points.map((p) =>
            candidates
                .map((q, i) => ({
                    i,
                    d: q.reduce((sum, v, j) => sum + (v - p[j]) ** 2, 0),
                }))
                .sort((a, b) => a.d - b.d || a.i - b.i),
        );
        for (const k of [1, 2, 7, candidates.length]) {
            const indices = await gpu.nearestNeighbors(inputs, { reference, k });
            const d = await gpu.squaredDistances(inputs, reference, indices);
            const want = expected.flatMap((row) => row.slice(0, k));
            close(
                await gpu.read(indices),
                want.map((v) => v.i),
            );
            close(
                await gpu.read(d),
                want.map((v) => v.d),
            );
        }
    });

    // A structured extension can retain the precise mean across JSON export and GPU replay.
    const algorithm = 'external-center-primitives';
    registerAlgorithm({
        name: algorithm,
        modelFormat: 'structured',
        outputWidth: 'input',
        async execute({ gpu, input, gpuFitted }) {
            const mean: GpuMatrix = gpuFitted?.origin ?? (await gpu.moments(input)).mean;
            return { output: await gpu.center(input, mean), model: { origin: mean } };
        },
    });
    try {
        const collection = {
            type: 'FeatureCollection' as const,
            features: [1e7, 1e7 + 1, 1e7 + 1].map((x) => ({
                type: 'Feature' as const,
                geometry: null,
                properties: { x },
            })),
        };
        const trained = await engine.fit({ algorithm, collection, attributes: ['x'] });
        const snapshot = JSON.parse(JSON.stringify(trained));
        close([snapshot.data.origin.rows, snapshot.data.origin.cols], [1, 1]);
        close(snapshot.data.origin.data, [1e7 + 2 / 3], 1e-7);
        const model = ComputeModel.fromJSON(snapshot);
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload(new Float32Array([1e7, 1e7 + 1]));
            const result = await model.predictGpu(gpu, input);
            if (gpu.readbacks.reads) throw new Error('Host copy during extension inference.');
            close(await gpu.read(result.output!), [-2 / 3, 1 / 3], 1e-6);
        });
    } finally {
        unregisterAlgorithm(algorithm);
    }
    return { passed: ['workspace-moments-and-replay', 'top-k-and-neighbor-parity', 'multi-target-least-squares'] };
}

test('primitives', gpuCase(runWebGpuCases));
