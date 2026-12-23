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
    expect(scene).not.toHaveProperty('createFeatureCounts');
    const origins = new Float32Array([0, 0, 0, 2, 0, 0]);
    const sampling = { type: 'direction', direction: [0, 0, 2] } as const;
    const request = { origins, sampling, query: { type: 'closest' } as const };
    try {
        const result = await scene.run({
            ...request,
            wgslBody: 'if(!hit.found){return -f32(originIndex);} return hit.normal.z+hit.distance;',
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
        const pending = scene.run({
            origins: observers,
            wgslBody: 'return select(0.0, f32(directionIndex), hit.found);',
            sampling: { type: 'directions', directions: [[0, 0, -1], [0, 0, 1]] },
            query: { type: 'all', maxHits: 4, distinctBy: 'feature' },
        });
        observers.features.reverse();
        inside.geometry.coordinates[0] = 99;
        const multi = await pending;
        multi.collection!.features.reverse();
        expect(multi.sampleById(inside.autkId, 1)).toEqual({
            count: 4, truncated: true, value: 1, blockedCount: 1, sampleCount: 2,
        });
        expect(multi.sampleById(outside.autkId, 1)).toEqual({
            count: 0, truncated: false, value: 0, blockedCount: 0, sampleCount: 2,
        });
        expect(multi.sampleById(inside.autkId, 2)).toBeUndefined();
        expect(multi.sampleById(allocateFeatureId())).toBeUndefined();
        expect(multi.hitById(inside.autkId)).toBeUndefined();
        expect(multi.hitById(inside.autkId, { direction: 1, rank: 3 })?.distance).toBe(7);
        expect(multi.hitById(inside.autkId, { direction: 1, rank: 4 })).toBeUndefined();
        expect(multi.hitById(outside.autkId, { direction: 1 })).toBeUndefined();
        // An invalid direction must never look up a neighboring observer.
        expect(multi.hitById(outside.autkId, { direction: 3 })).toBeUndefined();
        expect(multi.hitById(allocateFeatureId())).toBeUndefined();
        expect(result).not.toHaveProperty('hitById');
        for (const key of ['hit', 'counts', 'truncated', 'blockedCounts', 'values']) {
            expect(multi).not.toHaveProperty(key);
        }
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
        await GpuWorkspace.run(async gpu => {
            const counts = await city.createFeatureCounts(gpu);
            expect(city).not.toHaveProperty('runGpu');
            expect(city).not.toHaveProperty('scatter');
            await counts.add({ ...request, origins: points, sampling: { type: 'target', target: [100, 200, 0] } });
            await counts.add({ ...request, origins: points, sampling: { type: 'directions', directions: [[0,0,-1],[0,0,1]] } });
            expect(gpu.readbacks.reads).toBe(0);
            expect(await counts.read()).toEqual({
                features: [
                    { layerId: 'city', autkId: 0, value: 0 },
                    { layerId: 'city', autkId: building.autkId, value: 2 },
                ],
                blockedCount: 2, truncated: false,
            });
        });
        const r = await city.run({ ...request, origins: points, sampling: { type: 'target', target: [100, 200, 0] } });
        check(
            r.collection?.features[0].properties?.compute.raycast.autkId === building.autkId &&
                r.collection.features[0].autkId === points.features[0].autkId &&
                r.hitById(points.features[0].autkId)?.autkId === building.autkId &&
                !points.features[0].properties?.compute,
            'observer and blocker identities',
        );
        for (const hit of [r.hitById(points.features[0].autkId), r.collection?.features[0].properties?.compute.raycast]) {
            for (const key of ['featureIndex', 'ownerIndex', 'partIndex', 'triangleIndex']) {
                check(hit && !(key in hit), 'collection hit leaked ' + key);
            }
        }
        check(
            r.hitById(points.features[0].autkId)?.autkId === building.autkId && r.hitById(points.features[0].autkId)?.layerId === 'city' && r.hitById(points.features[0].autkId)?.position[2] === 8,
            'building identity and target',
        );
    } finally {
        await city.dispose();
    }
    for (const reverse of [false, true]) {
        const footprints = [building, { ...building, autkId: 0 }];
        const names = ['z', 'a'];
        if (reverse) {
            footprints.reverse();
            names.reverse();
        }
        const coincident = await engine.prepare({
            coordinateOrigin: [100, 200],
            layers: names.map(id => ({
                id, type: 'buildings', collection: { type: 'FeatureCollection', features: footprints },
            })),
        });
        try {
            const observerId = points.features[0].autkId;
            const options = { origins: points, sampling: { type: 'direction', direction: [0, 0, -1] } } as const;
            const first = await coincident.run({ ...options, query: { type: 'closest' } });
            expect(first.hitById(observerId)).toMatchObject({ autkId: 0, layerId: 'a' });
            const all = await coincident.run({ ...options, query: { type: 'all', maxHits: 4 } });
            expect(all.sampleById(observerId)).toMatchObject({ count: 4, truncated: false });
            expect(all.hitById(observerId, { rank: 1 })).toMatchObject({ autkId: 0, layerId: 'z' });
            expect(all.hitById(observerId, { rank: 2 })).toMatchObject({ autkId: building.autkId, layerId: 'a' });
        } finally {
            await coincident.dispose();
        }
    }
    const stacked = await engine.prepare({
        coordinateOrigin: [100, 200],
        layers: [8, 4].map(height => ({
            id: 'height-' + height, type: 'buildings',
            collection: { type: 'FeatureCollection', features: [{ ...building, properties: { height } }] },
        })),
    });
    try {
        await GpuWorkspace.run(async gpu => {
            const options = {
                origins: points,
                sampling: { type: 'directions', directions: [[0,0,-1], [0,0,1]] },
                query: { type: 'all', maxHits: 4 },
            } as const;
            const totals = await stacked.createFeatureCounts(gpu);
            await totals.add(options);
            expect(await totals.read()).toEqual({
                features: [8, 4].map(height => ({ layerId: 'height-' + height, autkId: building.autkId, value: 1 })),
                blockedCount: 1, truncated: false,
            });
            const invalid = { ...options, valid: await gpu.zeros(points.features.length, 1, 'u32') };
            // @ts-expect-error An array mask cannot identify Point features.
            await expect(totals.add(invalid)).rejects.toThrow(/mask/);
            const filtered = await stacked.createFeatureCounts(gpu);
            await filtered.add({ ...options, validIds: new Set() });
            expect((await filtered.read()).blockedCount).toBe(0);
            const validIds = new Set(points.features.map(feature => feature.autkId));
            const pending = filtered.add({ ...options, validIds });
            validIds.clear();
            await pending;
            expect((await filtered.read()).blockedCount).toBe(1);
            await expect(filtered.add({ ...options, validIds: new Set([allocateFeatureId()]) })).rejects.toThrow(/Unknown/);
            const limited = await stacked.createFeatureCounts(gpu);
            await limited.add({ ...options, query: { ...options.query, maxHits: 1 } });
            const summary = await limited.read();
            expect(summary.truncated).toBe(true);
            expect(summary.features.map(f => f.value)).toEqual([1, 0]);
        });
    } finally {
        await stacked.dispose();
    }
    return { passed: true };
}

test('raycast', gpuCase(runWebGpuCases));

test('triangulated building hits and weighted credit retain full IDs', gpuCase(async () => {
    const high = 2 ** 42 + 9;
    const { features } = ensureAutkIds({
        type: 'FeatureCollection',
        features: [high, 0].map(autkId => ({ type: 'Feature' as const, autkId, properties: {}, geometry: null })),
    });
    const face = (z: number, { autkId }: typeof features[number]) => ({
        autkId, vertices: [[-2, -1, z], [2, -1, z], [0, 2, z]] as const,
    });
    const triangles = [face(2, features[0]), face(1, features[1]), face(1.5, features[1])];
    const options = {
        origins: new Float32Array([0, 0, 0]),
        sampling: { type: 'direction', direction: [0, 0, 1] },
        query: { type: 'all', maxHits: 3 },
    } as const;
    for (const order of [triangles, [...triangles].reverse()]) {
        const scene = await new ComputeRaycast().prepare({ layers: [{ id: 'blocks', triangles: order }] });
        try {
            const hits = await scene.run(options);
            expect(hits.counts[0]).toBe(2);
            expect(hits.hit(0)?.autkId).toBe(0);
            expect(hits.hit(0, 1)?.autkId).toBe(high);
            expect(hits.hit(0)).not.toHaveProperty('ownerIndex');
            await GpuWorkspace.run(async gpu => {
                const counts = await scene.createFeatureCounts(gpu);
                await counts.addWeighted(options, {
                    inputs: [], outputs: [], maxPerHit: 3, body: 'contribution = 3u - rank;',
                });
                const totals = await counts.read();
                expect(totals.blockedCount).toBe(1);
                expect(new Map(totals.features.map(f => [f.autkId, f.value]))).toEqual(new Map([[0, 3], [high, 2]]));
                await counts.addWeighted(options, {
                    inputs: [], outputs: [], maxPerHit: 1, body: 'contribution = 2u;',
                });
                await expect(counts.read()).rejects.toThrow(/maxPerHit/);
            });
        } finally {
            await scene.dispose();
        }
    }
    return { status: 'passed' };
}));
