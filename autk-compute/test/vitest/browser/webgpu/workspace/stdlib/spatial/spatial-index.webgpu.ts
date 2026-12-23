import { test } from 'vitest';
import { gpuCase } from '../../../../../../../../test/fixtures/webgpu';
import '../../../../../../fixtures/gpu-errors';
import { GpuWorkspace, type GpuNeighborhood } from '../../../../../../../src';

function equal(actual: ArrayLike<number>, expected: ArrayLike<number>, name: string) {
    if (actual.length !== expected.length)
        throw new Error(name + ' length ' + actual.length + ' != ' + expected.length);
    for (let i = 0; i < actual.length; i++)
        if (actual[i] !== expected[i]) throw new Error(`${name}[${i}] ${actual[i]} != ${expected[i]}`);
}
async function rejects(fn: () => Promise<unknown>, message: RegExp) {
    try {
        await fn();
    } catch (error) {
        if (message.test(String(error))) return;
        throw error;
    }
    throw new Error('Expected rejection ' + message);
}

function oracle(points: number[][], queries?: number[][]) {
    return (queries ?? points).map((q, i) =>
        points
            .map((p, j) => ({
                j,
                d: p.reduce((sum, x, a) => Math.fround(sum + Math.fround(Math.fround(x - q[a]) ** 2)), 0),
            }))
            .filter(({ j }) => queries || i !== j)
            .sort((a, b) => a.d - b.d || a.j - b.j),
    );
}

async function graph(gpu: GpuWorkspace, result: GpuNeighborhood, expected: number[][]) {
    const offsets = await gpu.read(result.offsets);
    const ids = result.indices ? await gpu.read(result.indices) : [];
    const prefix = [0];
    for (const row of expected) prefix.push(prefix[prefix.length - 1] + row.length);
    equal(offsets, prefix, 'radius offsets');
    if (ids.length !== prefix[expected.length]) throw new Error('Invalid edge count');
    expected.forEach((row, i) =>
        equal(
            Array.from(ids.slice(offsets[i], offsets[i + 1])).sort((a, b) => a - b),
            row.sort((a, b) => a - b),
            'radius row ' + i,
        ),
    );
}

async function runWebGpuCases() {
    const passed: string[] = [];
    await GpuWorkspace.run(async (gpu) => {
        const data = Uint32Array.from({ length: 16717 }, (_, i) => (i * 71) % 19);
        const x = await gpu.upload(data);
        const hist = await gpu.histogram(x, 17);
        const prefix = await gpu.scan(x, { exclusive: true });
        const permutation = await gpu.argsort(x, { order: 'desc' });
        if (gpu.readbacks.reads) throw new Error('Unexpected ordering readback');
        let sum = 0;
        equal(
            await gpu.read(prefix),
            data.map((v) => {
                sum += v;
                return sum - v;
            }),
            'scan',
        );
        equal(
            await gpu.read(hist),
            Array.from({ length: 17 }, (_, i) => data.filter((v) => v === i).length),
            'histogram',
        );
        equal(
            await gpu.read(permutation),
            Array.from(data.keys()).sort((a, b) => data[b] - data[a]),
            'argsort',
        );
        const table = await gpu.upload([1, 5, 2, -3, 3, 5], 2);
        equal(await gpu.read(await gpu.sort(table, { column: 1 })), [2, -3, 1, 5, 3, 5], 'sort');
        equal(await gpu.read(await gpu.scan(await gpu.upload([1, 2, -1]))), [1, 3, 2], 'inclusive scan');
        const mask = await gpu.upload(new Uint32Array([2, 0, 1]));
        const selected = await gpu.compact(table, mask);
        if (!selected) throw new Error('Missing selected rows');
        equal(await gpu.read(selected), [1, 5, 3, 5], 'compact');
        if (await gpu.compact(table, await gpu.zeros(3, 1, 'u32'))) throw new Error('Empty mask');
        passed.push('ordering-scan-histogram-compaction');
    });
    for (const dim of [1, 2, 3, 4, 6, 12, 24]) {
        await GpuWorkspace.run(async (gpu) => {
            // Repeated sites, partial leaves, equal distances, a far outlier and ties after f32 rounding.
            const points = Array.from({ length: 279 }, (_, i) =>
                Array.from({ length: dim }, (_, c) =>
                    c === 0 ? i % 17 : c === 1 ? Math.floor(i / 17) % 11 : (i * (c + 3)) % 5,
                ),
            );
            points[17][0] = 100000;
            const queries = [
                [3, 4, 0],
                [-10, 0, 0],
                [110000, 0, 2],
            ].map((p) => Array.from({ length: dim }, (_, c) => p[c] ?? c % 3));
            const x = await gpu.upload(points.flat(), dim);
            const q = await gpu.upload(queries.flat(), dim);
            const self = oracle(points);
            const direct = await gpu.nearestNeighbors(x, { k: 21, strategy: 'brute-force' });
            equal(
                await gpu.read(direct),
                self.flatMap((row) => row.slice(0, 21).map((e) => e.j)),
                'direct f32',
            );
            const external = oracle(points, queries);
            const knn = (rows: typeof self, k: number) => rows.flatMap((row) => row.slice(0, k).map((e) => e.j));
            const radius = (rows: typeof self, r: number) =>
                rows.map((row) => row.filter((e) => e.d <= r * r).map((e) => e.j));
            for (const strategy of ['grid', 'bvh'] as const) {
                const before = gpu.readbacks.bytesRead;
                const index = await gpu.spatialIndex(x, { strategy });
                const one = await index.nearestNeighbors();
                const many = await index.nearestNeighbors({ k: 21 });
                const other = await index.nearestNeighbors({ queries: q, k: 9 });
                const explicit = await gpu.nearestNeighbors(x, { reference: x, strategy });
                if (gpu.readbacks.bytesRead !== before) throw new Error('KNN downloaded intermediates');
                equal(await gpu.read(one), knn(self, 1), strategy + ' one');
                equal(await gpu.read(many), knn(self, 21), strategy + ' many');
                equal(await gpu.read(other), knn(external, 9), strategy + ' reference');
                equal(await gpu.read(explicit), knn(oracle(points, points), 1), 'explicit self');
                const start = gpu.readbacks.bytesRead;
                const neighborhood = await index.radiusNeighbors({ radius: 5, queries: q });
                if (gpu.readbacks.bytesRead !== start + 4) throw new Error('Expected one edge count');
                await graph(gpu, neighborhood, radius(external, 5));
                await graph(gpu, await index.radiusNeighbors({ radius: 0 }), radius(self, 0));
                await graph(gpu, await gpu.radiusNeighbors(x, { strategy, radius: 1 }), radius(self, 1));
                index.release();
                index.release();
                await rejects(() => index.nearestNeighbors(), /Released/);
                equal(await gpu.read(one), knn(self, 1), 'results after index release');
            }
            await graph(
                gpu,
                await gpu.radiusNeighbors(q, { reference: x, radius: 5, strategy: 'brute-force' }),
                radius(external, 5),
            );
            await graph(gpu, await gpu.radiusNeighbors(q, { radius: 0 }), [[], [], []]);
            await rejects(() => gpu.radiusNeighbors(q, { radius: -1 }), /radius/);
            await rejects(() => gpu.nearestNeighbors(q, { strategy: 'grid', k: 3 }), /eligible/);
            passed.push('spatial-index-parity-' + dim + 'd');
        });
    }
    await GpuWorkspace.run(async (gpu) => {
        const line = await gpu.upload([1, 2, 4]);
        const lineIndex = await gpu.spatialIndex(line);
        equal(await gpu.read(await lineIndex.nearestNeighbors()), [1, 0, 1], 'indexed line');
        const wide = await gpu.upload(
            Float32Array.from({ length: 128 * 4 }, (_, i) =>
                i % 128 === 127 ? [0, 20, 3, 22][Math.floor(i / 128)] : 0,
            ),
            128,
        );
        const projected = await gpu.spatialIndex(wide);
        equal(
            await gpu.read(await projected.nearestNeighbors()),
            [2, 3, 0, 1],
            'full distances with identical projected bounds',
        );
        await graph(gpu, await projected.radiusNeighbors({ radius: 2 }), [[], [3], [], [1]]);
        equal(await gpu.read(await gpu.nearestNeighbors(line)), [1, 0, 1], 'line');
        const flat = await gpu.upload([0, 1, 2, 0, 1, 2, 0, 1, 2], 3);
        const index = await gpu.spatialIndex(flat);
        equal(await gpu.read(await index.nearestNeighbors({ k: 2 })), [1, 2, 0, 2, 0, 1], 'coincident');
        await graph(gpu, await index.radiusNeighbors({ radius: 0 }), [
            [1, 2],
            [0, 2],
            [0, 1],
        ]);
        // Exactly representable 3-4-5 triangles. Include the boundary and exclude the next point.
        const triangle = await gpu.upload([3, 4, 0, 0, -3, 4, 0, 6], 2);
        const origin = await gpu.upload([0, 0], 2);
        const triangleIndex = await gpu.spatialIndex(triangle);
        equal(
            await gpu.read(await triangleIndex.nearestNeighbors({ queries: origin, k: 4 })),
            [1, 0, 2, 3],
            'exact distances',
        );
        await graph(gpu, await triangleIndex.radiusNeighbors({ queries: origin, radius: 5 }), [[0, 1, 2]]);
        await graph(gpu, await triangleIndex.radiusNeighbors({ queries: origin, radius: 4.99 }), [[1]]);
        const single = await gpu.upload([3, 4], 2);
        const tree = await gpu.spatialIndex(single);
        await graph(gpu, await tree.radiusNeighbors({ radius: 5 }), [[]]);
        await rejects(() => tree.nearestNeighbors(), /eligible/);
        await rejects(() => tree.nearestNeighbors({ queries: line }), /width/);
        const large = await gpu.upload(
            Float32Array.from({ length: 2 * 16384 }, (_, i) => (i % 2 === 0 ? i / 2 : 0)),
            2,
        );
        const weights = await gpu.spatialWeights({ points: large, k: 1 });
        equal(
            await gpu.read(weights.indices),
            Array.from({ length: large.rows }, (_, i) => (i === 0 ? 1 : i - 1)),
            'automatic weights',
        );
        passed.push('spatial-index-degenerate-and-automatic');
    });
    return { passed };
}

test('spatial index', gpuCase(runWebGpuCases));
