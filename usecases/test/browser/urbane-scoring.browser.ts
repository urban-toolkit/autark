import type { FeatureCollection } from 'geojson';
import { expect, it } from 'vitest';
import { applyCollectionChanges } from '@urban-toolkit/autk-core';
import { computeScore, scoreEdits } from '../../src/urbane/src/compute-score';

it('reweights the same buildings without losing their geometry or other measurements', async () => {
    const source: FeatureCollection = {
        type: 'FeatureCollection',
        features: [0, 1].map(i => ({
            type: 'Feature', id: 'building-' + i, autkId: i ? 0 : 9001,
            geometry: { type: 'Point', coordinates: [i, 1] },
            properties: {
                compute: { sun: 3 + i }, building_id: 77 + i,
                sjoin: { count: { school_norm: i }, avg: { 'table_osm_roads.compute.skyViewFactor_norm': 1 - i } },
            },
        })),
    };
    const original = structuredClone(source);
    const first = await computeScore(source, ['school'], [0.75], 0.25);
    const snapshot = structuredClone(first);
    const second = await computeScore(first, ['school'], [0.5], 0.5);
    const reference = applyCollectionChanges(first, scoreEdits(second).reverse()).collection;
    expect(second).toEqual(reference);
    expect(await computeScore(second, ['school'], [0.5], 0.5)).toBe(second);
    expect(source).toEqual(original);
    expect(first).toEqual(snapshot);
    expect(second.features.every(f => !Object.hasOwn(f.properties!, 'scoreInputs'))).toBe(true);
    expect(second.features.map(f => f.properties?.sjoin.avg.skyExposure_norm)).toEqual([1, 0]);
    expect(first.features.map(f => f.properties?.compute.score)).toEqual([0.25, 0.75]);
    expect(second.features.map(f => f.properties?.compute.score)).toEqual([0.5, 0.5]);
    expect(second.features.map(f => f.properties?.compute.sun)).toEqual([3, 4]);
    expect(second.features.map(f => Reflect.get(f, 'autkId'))).toEqual([9001, 0]);
    expect(second.features.map(f => f.id)).toEqual(['building-0', 'building-1']);
    expect(second.features[0].geometry).toBe(source.features[0].geometry);
});
