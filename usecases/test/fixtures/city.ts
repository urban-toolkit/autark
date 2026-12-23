import { readFile } from 'node:fs/promises';
import { expect, onTestFinished, vi } from 'vitest';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';

export async function loadCity(name: string, file: string, area: Parameters<AutkDb['loadOsm']>[0]['queryArea'],
    layers: Array<'surface' | 'parks' | 'water' | 'roads' | 'buildings'>) {
    const db = new AutkDb();
    onTestFinished(async () => {
        vi.restoreAllMocks();
        await db.destroy();
    });
    await db.init();
    await db.setWorkspace(name);
    const bytes = await readFile(new URL(`../../public/data/${file}`, import.meta.url));
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
        if (String(url) !== `/data/${file}`) throw new Error(`Unexpected remote request: ${String(url)}`);
        return new Response(new Uint8Array(bytes));
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await db.loadOsm({ queryArea: area, pbfFileUrl: `/data/${file}`, autoLoadLayers: { layers: [...layers] } });
    expect(fetch).toHaveBeenCalled();
    expect(warn.mock.calls.some(([message]) => /falling back to exact area names|No complete geocode boundary/.test(String(message)))).toBe(false);
    expect(db.getLayersMetadata().map(layer => layer.type)).toEqual(layers);
    for (const layer of layers) {
        const collection = await db.getLayer(`table_osm_${layer}`);
        if (!isVectorFeatureCollection(collection)) throw new Error('Expected vector layer');
        expect(collection.features.length, `${name}/${layer}`).toBeGreaterThan(0);
        if (['surface', 'parks', 'water'].includes(layer)) {
            expect(collection.features.every(feature => ['Polygon', 'MultiPolygon'].includes(feature.geometry?.type ?? ''))).toBe(true);
        }
    }
    const water = await db.getLayer('table_osm_water');
    if (!isVectorFeatureCollection(water)) throw new Error('Expected vector water');
    return { db, water, warn };
}
