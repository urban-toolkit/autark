import { test } from 'vitest';
import { gpuCase } from '../../../../../../../../test/fixtures/webgpu';
import { GpuWorkspace, type GpuMatrix, type GpuNeighborhood } from '../../../../../../../src';
import { treeShape } from '../../../../../../../src/workspace/stdlib/spatial/indexing/spatial-index';

function sample(n: number, clustered = false) {
    let seed = 53;
    return Float32Array.from({ length: n * 2 }, (_, i) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const u = seed / 2 ** 32;
        return clustered ? (i % 8) + u * 0.01 : u;
    });
}

async function roads() {
    const res = await fetch('/gallery/public/data/mnt_roads.geojson');
    const data = await res.json();
    const points = new Map<number, number[]>();
    for (const { properties, geometry } of data.features) {
        if (geometry.type !== 'LineString') continue;
        points.set(properties.u, geometry.coordinates[0]);
        points.set(properties.v, geometry.coordinates[geometry.coordinates.length - 1]);
    }
    return Float32Array.from([...points.values()].flatMap(([x, y]) => [(x + 74) * 84400, (y - 40.7) * 111000]));
}

async function measure<T>(fn: () => Promise<T>) {
    const times: number[] = [];
    let value = await fn();
    for (let i = 0; i < 3; i++) {
        const start = performance.now();
        value = await fn();
        times.push(performance.now() - start);
    }
    return { value, ms: +times.sort((a, b) => a - b)[1].toFixed(2) };
}

async function runWebGpuCases() {
    const cases: Record<string, Float32Array> = {
        medium: sample(4096),
        uniform: sample(16384),
        large: sample(65536),
        clustered: sample(32768, true),
        coincident: new Float32Array(32768 * 2),
        manhattan: await roads(),
    };
    const results = [];
    for (const [name, data] of Object.entries(cases)) {
        results.push(
            await GpuWorkspace.run(async (gpu) => {
                const points = await gpu.upload(data, 2);
                async function readIds(operation: Promise<GpuMatrix>) {
                    const out = await operation;
                    const ids = await gpu.read(out);
                    gpu.release(out);
                    return ids;
                }
                async function readGraph(operation: Promise<GpuNeighborhood>) {
                    const { offsets, indices } = await operation;
                    const starts = await readIds(Promise.resolve(offsets));
                    const ids = indices ? await readIds(Promise.resolve(indices)) : new Uint32Array();
                    return { starts, ids };
                }
                const base = await measure(() =>
                    readIds(gpu.nearestNeighbors(points, { k: 8, strategy: 'brute-force' })),
                );
                const check = (ids: ArrayLike<number>, label: string) => {
                    if (ids.length !== base.value.length) throw new Error('Wrong KNN length');
                    for (let i = 0; i < ids.length; i++)
                        if (ids[i] !== base.value[i])
                            throw new Error(`${name} ${label}[${i}] ${ids[i]} != ${base.value[i]}`);
                };
                const automatic = await measure(() => readIds(gpu.nearestNeighbors(points, { k: 8 })));
                check(automatic.value, 'automatic');
                const stats: Record<string, number> = { bruteMs: base.ms, autoMs: automatic.ms };
                for (const strategy of ['grid', 'bvh'] as const) {
                    const once = await measure(() => readIds(gpu.nearestNeighbors(points, { k: 8, strategy })));
                    check(once.value, strategy);
                    const index = await gpu.spatialIndex(points, { strategy });
                    const reused = await measure(() => readIds(index.nearestNeighbors({ k: 8 })));
                    check(reused.value, strategy);
                    index.release();
                    stats[strategy + 'Ms'] = once.ms;
                    stats[strategy + 'ReuseMs'] = reused.ms;
                }
                if (name === 'large') {
                    const radius = 0.006;
                    const exact = await measure(() =>
                        readGraph(gpu.radiusNeighbors(points, { radius, strategy: 'brute-force' })),
                    );
                    const index = await gpu.spatialIndex(points);
                    const auto = await measure(() => readGraph(gpu.radiusNeighbors(points, { radius })));
                    const reusable = await measure(() => readGraph(index.radiusNeighbors({ radius })));
                    for (const {
                        value: { starts, ids },
                    } of [auto, reusable]) {
                        if (starts.some((v, i) => v !== exact.value.starts[i])) throw new Error('Wrong radius offsets');
                        for (let row = 0; row < points.rows; row++) {
                            const a = starts[row],
                                b = starts[row + 1];
                            if (
                                ids
                                    .slice(a, b)
                                    .sort()
                                    .some((v, i) => v !== exact.value.ids[a + i])
                            )
                                throw new Error('Wrong radius match');
                        }
                    }
                    stats.radiusEdges = exact.value.ids.length;
                    stats.radiusBruteMs = exact.ms;
                    stats.radiusAutoMs = auto.ms;
                    stats.radiusReuseMs = reusable.ms;
                }
                // Logical resident storage, excluding source, outputs and build scratch.
                return { name, n: points.rows, indexBytes: points.rows * 4 + treeShape(points.rows).bytes, ...stats };
            }),
        );
    }
    return results;
}

test('neighbors benchmark', gpuCase(runWebGpuCases), 600_000);
