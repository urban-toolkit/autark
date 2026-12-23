import { expect, it, vi } from 'vitest';
import { ComputeRender } from '../../../../../../src/pipelines/render/render';

it('rejects invalid shared coordinate origins before attempting GPU work', async () => {
    for (const coordinateOrigin of [[NaN, 0], [0, Infinity], [0], [0, 0, 0]]) {
        await expect(new ComputeRender().run({
            coordinateOrigin: coordinateOrigin as [number, number], layers: [],
            viewpoints: { collection: { type: 'FeatureCollection', features: [] } }, aggregation: { type: 'classes' },
        })).rejects.toThrow(/coordinateOrigin must contain two finite coordinates/);
    }
});

it.each([0, -8, -16, 7, 8.5, NaN, Infinity, -Infinity])('rejects invalid tile size %s before requesting a device', async tileSize => {
    const render = new ComputeRender();
    const getDevice = vi.spyOn(render as any, 'getDevice');
    await expect(render.run({
        tileSize,
        layers: [{ id: 'polygons', type: 'polygons', collection: { type: 'FeatureCollection', features: [] } }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [] } }, aggregation: { type: 'classes' },
    })).rejects.toThrow(/tileSize must be a positive integer multiple of 8/);
    expect(getDevice).not.toHaveBeenCalled();
    getDevice.mockRestore();
});

it('accepts a fixed origin without altering the empty-viewpoint result', async () => {
    const result = await new ComputeRender().run({
        coordinateOrigin: [-8230000, 4940000],
        layers: [{ id: 'buildings', type: 'buildings', collection: { type: 'FeatureCollection', features: [{
            type: 'Feature', properties: { height: 10 },
            geometry: { type: 'Polygon', coordinates: [[[-8230000, 4940000], [-8229990, 4940000], [-8230000, 4940010], [-8230000, 4940000]]] },
        }] } }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [] } }, aggregation: { type: 'classes' },
    });
    expect(result.features).toEqual([]);
});
