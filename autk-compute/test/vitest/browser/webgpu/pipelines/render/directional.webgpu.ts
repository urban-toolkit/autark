import { ensureAutkIds } from '@urban-toolkit/autk-core';
import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../../../test/fixtures/webgpu';
import '../../../../../fixtures/gpu-errors';
import { AutkComputeEngine, type RenderLayer } from '../../../../../../src';

const engine = new AutkComputeEngine();

test('directional batches preserve receiver order and support subsequent analysis', gpuCase(async () => {
    const scene = await engine.prepareRender({
        mesh: {
            positions: new Float32Array([-2, -2, 2, 2, -2, 2, 2, 2, 2, -2, 2, 2]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        },
        receivers: new Float32Array([0, 0, 0, 5, 5, 0, -5, -5, 0]),
    });
    const sampling = {
        type: 'directional-interval' as const,
        start: [0, 0, 1] as const,
        end: [0.25, 0, 1] as const,
        samples: 9,
    };
    try {
        const run = await scene.run({ sampling, maxSlicesPerBatch: 2 });
        expect([run.batchCount, ...run.count, ...run.longestRun]).toEqual([5, 9, 0, 0, 9, 0, 0]);
        // Applications can feed measurements back into numerical algorithms in receiver order.
        const exposure = await engine.run({
            algorithm: 'descriptive-statistics',
            attributes: ['blockedSamples'],
            collection: {
                type: 'FeatureCollection',
                features: Array.from(run.count, (blockedSamples) => ({
                    type: 'Feature' as const,
                    geometry: null,
                    properties: { blockedSamples },
                })),
            },
        });
        expect(exposure.statistics!.blockedSamples.mean).toBe(3);
        await expect(scene.run({ sampling, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
        const single = await scene.run({ sampling: { type: 'directions', directions: [[0, 0, 1]] } });
        expect(Array.from(single.blocked!)).toEqual([1, 0, 0]);
        const masks = await scene.run({ sampling: { ...sampling, samples: 35 }, maxSlicesPerBatch: 4, output: 'masks' });
        expect(masks.masks?.map((m) => Array.from(m))).toEqual(
            Array.from({ length: 35 }, () => [1, 0, 0]),
        );
        await engine.workspace(async (gpu) => {
            const runs = await scene.runGpu(gpu, { sampling });
            const counts = await gpu.map({ inputs: [runs], rows: 3, cols: 1, body: 'return f32(x0[row*4u]);' });
            expect((await gpu.read(await gpu.reduce(counts, 'sum')))[0]).toBe(9);
        });
    } finally {
        await scene.dispose();
    }
    await expect(scene.run({ sampling })).rejects.toThrow(/disposed/);
    return { passed: ['directional-batches'] };
}));

test('building layers use a shared origin, independent height scales and receiver normals', gpuCase(async () => {
    const origin: [number, number] = [1_000_000, 2_000_000];
    const building = (x: number, scale: number): RenderLayer => ({
        id: 'building-' + x, type: 'buildings', buildingHeightScale: scale,
        collection: { type: 'FeatureCollection', features: [{
            type: 'Feature', properties: { height: 4 },
            geometry: { type: 'Polygon', coordinates: [
                [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]].map(([u, v]) => [origin[0] + x + u, origin[1] + v]),
            ] },
        }] },
    });
    const receivers = ensureAutkIds({
        type: 'FeatureCollection' as const,
        features: [2, 12, 7, 8].map((x, i) => ({
            type: 'Feature' as const, properties: {}, autkId: [0, 2 ** 43, 97, 10][i],
            geometry: { type: 'Point' as const, coordinates: [origin[0] + x, origin[1] + 2, 6] },
        })),
    });
    const ids = receivers.features.map(f => f.autkId);
    const normals = new Map(ids.map((id, i) => [id, [0, 0, i === 3 ? -2 : 2] as const]));
    const scene = await engine.prepareRender({
        coordinateOrigin: origin,
        layers: [building(0, 1), building(10, 2)],
        receivers, normals,
    });
    receivers.features.reverse();
    normals.clear();
    const sampling = { type: 'directions', directions: [[0, 0, 1]] } as const;
    try {
        await expect(scene.run({ sampling, resolution: 0 })).rejects.toThrow(/resolution/);
        const result = await scene.run({ sampling, resolution: 128 });
        // At z=6 only the scaled roof (z=8) and the downward-facing receiver are blocked.
        expect(ids.map(id => result.byId.get(id)?.blocked)).toEqual([false, true, false, true]);
        expect(result).not.toHaveProperty('count');
        const reversed = { ...result, byId: new Map([...result.byId].reverse()) };
        const runs = await engine.reduceFeatureRuns([result, reversed, result]);
        expect(ids.map(id => runs.get(id)?.longestRun)).toEqual([0, 3, 0, 3]);
        await expect(engine.reduceFeatureRuns([result, { ...result, byId: new Map() }])).rejects.toThrow(/receiver IDs/);
        return { passed: ['building-scale-and-normals'] };
    } finally {
        await scene.dispose();
    }
}));
