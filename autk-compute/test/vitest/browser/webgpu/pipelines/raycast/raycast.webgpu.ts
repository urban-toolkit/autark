import { ensureAutkIds, allocateFeatureId } from '@urban-toolkit/autk-core';
import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../../../test/fixtures/webgpu';
import '../../../../../fixtures/gpu-errors';
import { AutkComputeEngine, ComputeRaycast, GpuWorkspace } from '../../../../../../src';
import type { Feature, FeatureCollection, Point, Polygon } from 'geojson';

function check(condition: unknown, message: string) {
    if (!condition) throw new Error(message);
}
async function runWebGpuCases() {
    const engine = new ComputeRaycast();
    // A stack of 32 planes in reverse distance order. Two triangles per owner.
    const positions = new Float32Array(32 * 9);
    for (let i = 0; i < 32; i++) {
        const z = 32 - i;
        positions.set([-1, -1, z, 1, -1, z, 0, 1, z], i * 9);
    }
    const mesh = { positions, ownerIndices: Uint32Array.from({ length: 32 }, (_, i) => Math.floor(i / 2)) };
    const scene = await engine.prepare({ mesh });
    expect(scene.featureCount).toBe(0);
    expect(() => scene.featureValues([7])).toThrow(/Raw meshes/);
    const origins = new Float32Array([0, 0, 0, 2, 0, 0]);
    const sampling = { type: 'direction', direction: [0, 0, 2] } as const;
    const request = { origins, sampling, query: { type: 'closest' } as const };
    try {
        const result = await scene.run({
            ...request,
            wgslBody: 'if(!hit.found){return -1.0;} return hit.normal.z+hit.distance;',
        });
        check(
            result.hit(0)?.triangleIndex === 31 && result.hit(0)?.ownerIndex === 15 && result.hit(0)?.distance === 1,
            'nearest triangle',
        );
        check(result.values[0] === 2 && result.values[1] === -1 && !result.hit(1), 'custom WGSL hit and miss');
        const observers = ensureAutkIds<FeatureCollection<Point>>({
            type: 'FeatureCollection',
            features: [2 ** 40 + 17, 0].map((autkId, i) => ({
                type: 'Feature', autkId, properties: {}, geometry: { type: 'Point', coordinates: [2 - 2 * i, 0, 0] },
            })),
        });
        const [outside, inside] = observers.features;
        const multi = await scene.run({
            origins: observers,
            sampling: { type: 'directions', directions: [[0, 0, -1], [0, 0, 1]] },
            query: { type: 'all', maxHits: 4, distinctBy: 'feature' },
        });
        observers.features.reverse();
        multi.collection!.features.reverse();
        expect(multi.hitById(inside.autkId)).toBeUndefined();
        expect(multi.hitById(inside.autkId, { direction: 1, rank: 3 })?.distance).toBe(7);
        expect(multi.hitById(inside.autkId, { direction: 1, rank: 4 })).toBeUndefined();
        expect(multi.hitById(outside.autkId, { direction: 1 })).toBeUndefined();
        // An invalid direction must never look up a neighboring observer.
        expect(multi.hitById(outside.autkId, { direction: 3 })).toBeUndefined();
        expect(multi.hitById(allocateFeatureId())).toBeUndefined();
        expect(result.hitById(inside.autkId)).toBeUndefined();
        const many = await scene.run({ ...request, query: { type: 'all', maxHits: 4, distinctBy: 'feature' } });
        check(
            many.counts[0] === 4 && many.truncated[0] === 1 && many.hit(0, 3)?.distance === 7,
            'bounded distinct hits',
        );
        const once = await new AutkComputeEngine().raycastPipeline({
            mesh,
            ...request,
            query: { type: 'all', maxHits: 4, distinctBy: 'feature' },
            wgslBody: 'return hit.distance * 2.0;',
        });
        check(
            once.counts.join() === many.counts.join() &&
                once.truncated.join() === many.truncated.join() &&
                once.hit(0, 3)?.distance === many.hit(0, 3)?.distance &&
                once.hit(0, 3)?.value === 14 &&
                !once.hit(1),
            'one-shot hits remain readable after automatic disposal',
        );
        const target = await scene.run({ ...request, sampling: { type: 'target', target: [0, 0, 0.5] } });
        check(!target.counts[0], 'target distance');
        const any = await scene.run({
            origins,
            query: { type: 'any' },
            sampling: {
                type: 'directions',
                directions: [
                    [0, 0, 1],
                    [0, 0, -1],
                    [1, 0, 0],
                ],
            },
        });
        check(any.blockedCounts.join() === '1,0', 'counts and parallel slabs');
        await GpuWorkspace.run(async (gpu) => {
            const hits = await scene.runGpu(gpu, request);
            const values = await gpu.map({
                inputs: [hits],
                rows: 2,
                cols: 1,
                body: 'return bitcast<f32>(x0[row*6u+4u]);',
            });
            check((await gpu.read(values)).join() === '1,0', 'GPU composition');
        });
    } finally {
        await scene.dispose();
    }
    const points = ensureAutkIds<FeatureCollection<Point>>({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [100, 200, 20] }, properties: {} }],
    });
    const building: Feature<Polygon> & { autkId: number } = {
        type: 'Feature',
        autkId: 2 ** 42 + 876,
        id: 17,
        properties: { height: 8 },
        geometry: {
            type: 'Polygon',
            coordinates: [
                [
                    [99, 199],
                    [101, 199],
                    [101, 201],
                    [99, 201],
                    [99, 199],
                ],
            ],
        },
    };
    const city = await engine.prepare({
        coordinateOrigin: [100, 200],
        layers: [
            {
                id: 'city',
                type: 'buildings',
                collection: {
                    type: 'FeatureCollection',
                    features: [
                        { ...building, autkId: 0, geometry: { type: 'Polygon', coordinates: [
                            [[111, 199], [113, 199], [113, 201], [111, 201], [111, 199]],
                        ] } },
                        building,
                    ],
                },
            },
        ],
    });
    try {
        expect(city.featureCount).toBe(2);
        expect(() => city.featureValues([1])).toThrow(/one value/);
        await GpuWorkspace.run(async gpu => {
            const counts = await gpu.zeros(city.featureCount, 1, 'u32');
            await city.scatter(gpu, { ...request, origins: points, sampling: { type: 'target', target: [100, 200, 0] } },
                { inputs: [], outputs: [counts], body: 'atomicAdd(&out0[ownerIndex], 1u);' });
            expect(city.featureValues(await gpu.read(counts))).toEqual([
                { layerId: 'city', autkId: 0, value: 0 },
                { layerId: 'city', autkId: building.autkId, value: 1 },
            ]);
        });
        const r = await city.run({ ...request, origins: points, sampling: { type: 'target', target: [100, 200, 0] } });
        check(
            r.collection?.features[0].properties?.compute.raycast.autkId === building.autkId &&
                r.collection.features[0].autkId === points.features[0].autkId &&
                r.hitById(points.features[0].autkId)?.autkId === building.autkId &&
                !points.features[0].properties?.compute,
            'observer and blocker identities',
        );
        for (const hit of [r.hit(0), r.collection?.features[0].properties?.compute.raycast]) {
            for (const key of ['featureIndex', 'ownerIndex', 'partIndex', 'triangleIndex']) {
                check(hit && !(key in hit), 'collection hit leaked ' + key);
            }
        }
        check(
            r.hit(0)?.autkId === building.autkId && r.hit(0)?.layerId === 'city' && r.hit(0)?.position[2] === 8,
            'building identity and target',
        );
    } finally {
        await city.dispose();
    }
    return { passed: true };
}

test('raycast', gpuCase(runWebGpuCases));
