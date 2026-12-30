import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCameraMatrices, ComputeRender, type CameraSample, type RenderViewpoints } from '../../../../../../src';
import { resolveRenderViewpoints } from '../../../../../../src/pipelines/render/viewpoint';

afterEach(() => vi.restoreAllMocks());

describe('camera samples supplied by the caller', () => {
    const collection = ensureAutkIds<FeatureCollection>({ type: 'FeatureCollection', features: [2 ** 40 + 3, 0].map((autkId, x) => ({
        type: 'Feature', autkId, properties: {}, geometry: { type: 'Point', coordinates: [x, 0, 2] },
    })) });
    const [far, zero] = collection.features.map(feature => feature.autkId);
    const sample: CameraSample = { autkId: zero, eye: [1, 0, 2], lookAt: [1, 1, 2] };
    const run = (render: ComputeRender, viewpoints: RenderViewpoints) => render.run({
        layers: [{ id: 'ground', collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
            geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [0, 10], [0, 0]]] },
        }] } }],
        viewpoints, aggregation: { type: 'classes' },
    });

    it('keep their order and stay as submitted when the caller edits them', () => {
        const samples = [sample, { ...sample, autkId: far }, sample].map(item => structuredClone(item));
        const submitted = structuredClone(samples);
        const resolved = resolveRenderViewpoints({ collection, samples });
        samples[0].autkId = far;
        samples[1].lookAt[0] = NaN;
        samples.pop();
        expect(resolved.samples).toEqual(submitted);
    });

    it('center the scene on their eyes, even if their viewpoint has no geometry', async () => {
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockRejectedValue(new Error('no device'));
        const triangulate = vi.spyOn(render as any, 'triangulateLayer');
        const [viewpoint] = ensureAutkIds({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: null }] }).features;
        const samples = [583300, 583400].map((x): CameraSample => ({ autkId: viewpoint.autkId, eye: [x, 4507360, 2], lookAt: [x, 4507361, 2] }));
        const placeless: FeatureCollection<null> = { type: 'FeatureCollection', features: [viewpoint] };
        await expect(run(render, { collection: placeless, samples })).rejects.toThrow('no device');
        expect(triangulate.mock.calls[0][1]).toEqual([583350, 4507360]);
    });

    it('can be empty, which reports every viewpoint without a device', async () => {
        const render = new ComputeRender();
        const device = vi.spyOn(render as any, 'getDevice');
        const result = await run(render, { collection, samples: [] });
        expect(result.features.map(feature => [feature.autkId, feature.properties!.compute.render]))
            .toEqual([far, zero].map(id => [id, { sampleCount: 0, classes: { polygons: 0 } }]));
        expect(device).not.toHaveBeenCalled();
    });

    it('preserves the direction of short vectors in projected coordinates', () => {
        const eye: CameraSample['eye'] = [583300, 4507360, 2];
        const matrix = (distance: number) => {
            const lookAt: CameraSample['lookAt'] = [eye[0] + distance, eye[1], eye[2]];
            const { samples } = resolveRenderViewpoints({ collection, samples: [{ autkId: zero, eye, lookAt }] });
            return buildCameraMatrices(samples, [eye[0], eye[1]], 90, 1, 5000);
        };
        expect(matrix(1e-7)).toEqual(matrix(1));
    });

    it('rejects undefined directions when building matrices directly', () => {
        for (const x of [1, NaN, Infinity]) {
            const camera: CameraSample = { ...sample, lookAt: [x, 0, 2] };
            expect(() => buildCameraMatrices([camera], [0, 0], 90, 1, 5000)).toThrow(/finite, nonzero direction/);
        }
    });

    const sparse: CameraSample['eye'] = [0, 2, 3];
    Reflect.deleteProperty(sparse, 1);
    const invalid: [string, RenderViewpoints, RegExp][] = [
        // @ts-expect-error JavaScript callers can still mix camera modes.
        ['a sampling', { collection, samples: [sample], sampling: {} }, /takes the place of strategy and sampling/],
        // @ts-expect-error An empty array still selects explicit cameras.
        ['a strategy', { collection, samples: [], strategy: { type: 'centroid' } }, /takes the place of strategy and sampling/],
        ['an unknown ID', { collection, samples: [sample, { ...sample, autkId: 1 as AutkId }] }, /samples\[1\] has autkId 1, which no feature.*ensureAutkIds/],
        ['an eye without height', { collection, samples: [{ ...sample, eye: [1, 0] as unknown as CameraSample['eye'] }] }, /samples\[0\] needs an eye and a lookAt/],
        ['a missing target', { collection, samples: [{ ...sample, lookAt: undefined as unknown as CameraSample['lookAt'] }] }, /samples\[0\] needs an eye and a lookAt/],
        ['a target that is not finite', { collection, samples: [{ ...sample, lookAt: [1, NaN, 2] }] }, /samples\[0\] needs an eye and a lookAt/],
        ['a sparse eye', { collection, samples: [{ ...sample, eye: sparse }] }, /finite coordinates/],
        ['a sparse target', { collection, samples: [{ ...sample, lookAt: sparse }] }, /finite coordinates/],
        ['a target at the eye', { collection, samples: [{ ...sample, lookAt: [1, 0, 2] }] }, /at different points/],
    ];
    it.each(invalid)('reject %s before GPU work', async (_name, viewpoints, reason) => {
        const render = new ComputeRender();
        const device = vi.spyOn(render as any, 'getDevice');
        await expect(run(render, viewpoints)).rejects.toThrow(reason);
        expect(device).not.toHaveBeenCalled();
    });
});
