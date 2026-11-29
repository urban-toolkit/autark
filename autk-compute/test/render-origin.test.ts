import { expect, it } from 'vitest';
import { ComputeRender } from '../src/compute-render';

it('rejects invalid shared coordinate origins before attempting GPU work', async () => {
    for (const coordinateOrigin of [[NaN, 0], [0, Infinity], [0], [0, 0, 0]]) {
        await expect(new ComputeRender().run({
            coordinateOrigin: coordinateOrigin as [number, number], layers: [],
            viewpoints: { collection: { type: 'FeatureCollection', features: [] } }, aggregation: { type: 'classes' },
        })).rejects.toThrow(/coordinateOrigin must contain two finite coordinates/);
    }
});

it('accepts a fixed origin without altering the empty-viewpoint result', async () => {
    const result = await new ComputeRender().run({
        coordinateOrigin: [-8230000, 4940000],
        layers: [{ id: 'buildings', type: 'buildings', collection: { type: 'FeatureCollection', features: [] } }],
        viewpoints: { collection: { type: 'FeatureCollection', features: [] } }, aggregation: { type: 'classes' },
    });
    expect(result.features).toEqual([]);
});
