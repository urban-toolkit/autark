import type { FeatureCollection } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import type { RenderLayer, RenderViewpoints } from '../src/api';
import { ComputeRender } from '../src/compute-render';
import { resolveRenderViewpoints } from '../src/viewpoint';
import type { CameraSample } from '../src/viewpoint';

const collection: FeatureCollection = { type: 'FeatureCollection', features: [0, 1].map(x => ({
    type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [x, 0, 2] },
})) };
const sample: CameraSample = { collectionIndex: 1, eye: [1, 0, 2], lookAt: [1, 1, 2] };
const layer = (countAs?: string): RenderLayer => ({
    id: `layer-${countAs}`, type: 'buildings', countAs, collection: { type: 'FeatureCollection', features: [] },
});

describe('camera samples given by the caller', () => {
    it('are taken as they are, in their order', () => {
        const samples = [sample, { ...sample, collectionIndex: 0 }, sample];
        expect(resolveRenderViewpoints({ collection, samples, strategy: undefined, sampling: undefined })).toEqual({ collection, samples });
    });

    it('can be none, which answers zero samples without a GPU', async () => {
        const render = new ComputeRender();
        const getDevice = vi.spyOn(render as any, 'getDevice');
        const result = await render.run({
            layers: [layer('tower')], aggregation: { type: 'classes', includeBackground: true }, viewpoints: { collection, samples: [] },
        });
        expect(result.features.map(feature => feature.properties?.compute.render))
            .toEqual([0, 1].map(() => ({ sampleCount: 0, classes: { tower: 0, background: 0 } })));
        expect(getDevice).not.toHaveBeenCalled();
    });

    it.each([
        ['a sampling beside them', { samples: [], sampling: {} }, /takes the place of strategy and sampling/],
        ['a strategy beside them', { samples: [], strategy: { type: 'centroid' } }, /takes the place of strategy and sampling/],
        ['a feature that the collection lacks', { samples: [sample, { ...sample, collectionIndex: 2 }] }, /samples\[1\] has collectionIndex 2, but the collection has 2 feature/],
        ['a negative index', { samples: [{ ...sample, collectionIndex: -1 }] }, /samples\[0\] has collectionIndex -1/],
        ['a broken index', { samples: [{ ...sample, collectionIndex: 0.5 }] }, /samples\[0\] has collectionIndex 0\.5/],
        ['an eye without a height', { samples: [{ ...sample, eye: [1, 0] }] }, /samples\[0\] needs an eye and a lookAt of three finite numbers/],
        ['a target that is no number', { samples: [{ ...sample, lookAt: [1, NaN, 2] }] }, /samples\[0\] needs an eye and a lookAt of three finite numbers/],
        ['a target at the eye', { samples: [{ ...sample, lookAt: [1, 0, 2] }] }, /apart from each other/],
    ])('refuse %s before any GPU work', async (_name, viewpoints, message) => {
        const render = new ComputeRender();
        const getDevice = vi.spyOn(render as any, 'getDevice');
        await expect(render.run({
            layers: [layer()], aggregation: { type: 'classes' }, viewpoints: { collection, ...viewpoints } as RenderViewpoints,
        })).rejects.toThrow(message);
        expect(getDevice).not.toHaveBeenCalled();
    });
});

describe('the class a layer counts under', () => {
    const classes = (names: (string | undefined)[]) => new ComputeRender()['buildRenderMetadata'](
        names.map(name => layer(name)), { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' });

    it('is its name, or its type without one, and layers of one class share it', () => {
        const metadata = classes(['tree', undefined, 'tree', 'buildings']);
        expect(metadata.layerTypes).toEqual(['tree', 'buildings', 'sky']);
        expect(metadata.layerTypeIndexByLayer).toEqual([0, 1, 0, 1]);
    });

    it('is not the background', () => {
        expect(() => classes(['tree', 'sky'])).toThrow(/backgroundLayerType "sky" must not match a rendered layer type/);
    });
});

it('counts pixel totals towards the memory that object aggregation may take', () => {
    const render = new ComputeRender();
    const check = (coverage?: 'tile-pixels') => render['validateObjectAggregationCpuBufferSize'](1000, {
        ...render['buildRenderMetadata']([layer()], { type: 'objects', coverage }), objectKeys: Array(30_000),
    });
    expect(() => check()).not.toThrow();
    expect(() => check('tile-pixels')).toThrow(/requires 360000000 bytes on the CPU/);
});
