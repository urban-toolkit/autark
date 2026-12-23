import { expect, test } from 'vitest';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { AutkMap } from '@urban-toolkit/autk-map';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import { gpuCase } from '../../../fixtures/webgpu';

test('a computed attribute follows stored IDs through a filtered chart and a reordered map', gpuCase(async () => {
    const db = new AutkDb();
    const host = document.body.appendChild(document.createElement('div'));
    const canvas = host.appendChild(document.createElement('canvas'));
    const map = new AutkMap(canvas, { showUi: false });
    let plot: AutkPlot | undefined;
    try {
        const [low, middle, high] = [57, 0, 912] as AutkId[];
        await db.init({ duckdbBundles });
        await db.loadGeojson({
            outputTableName: 'sites', layerType: 'points', sourceCrs: 'EPSG:3395',
            geojsonObject: {
                type: 'FeatureCollection',
                features: [low, middle, high].map((autkId, i) => ({
                    type: 'Feature', id: 10 + i, autkId, properties: { value: [10, 30, 90][i] },
                    geometry: { type: 'Point', coordinates: [1000 + i * 15, 1200] },
                })),
            },
        });
        const sites = await db.getLayer('sites');
        if (!isVectorFeatureCollection(sites)) throw new Error('Expected a point layer');
        const engine = new AutkComputeEngine();
        const { collection } = await engine.run({
            collection: sites, algorithm: 'min-max', attributes: ['value'], outputColumns: ['score'],
        });
        const byId = indexFeatures(collection);
        expect([...byId.keys()].sort((a, b) => a - b)).toEqual([0, 57, 912]);
        expect(byId.get(middle)?.properties?.compute.score).toBeCloseTo(0.25);
        expect(byId.get(low)?.properties?.compute.score).toBe(0);
        expect(byId.get(high)?.properties?.compute.score).toBe(1);
        await map.init();
        map.loadCollection('sites', { type: 'points', sourceCrs: 'EPSG:3395', property: 'properties.compute.score',
            collection: { ...collection, features: [high, middle, low].map(id => byId.get(id)!) } });
        plot = new AutkPlot(host.appendChild(document.createElement('div')), {
            type: 'table', attributes: { axis: ['value'] },
            collection: { ...collection, features: [byId.get(low)!, byId.get(middle)!] },
        });
        expect(map.getFeatureIds('sites')).toEqual([912, 0, 57]);
        plot.setSelection(map.getFeatureIds('sites').slice(0, 2));
        expect(plot.selection).toEqual([0]);
        expect(byId.get(plot.selection[0])?.properties?.value).toBe(30);
        return { status: 'passed' };
    } finally {
        plot?.destroy();
        map.destroy();
        host.remove();
        await db.destroy();
    }
}), 120_000);
