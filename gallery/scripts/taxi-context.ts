// Run in the preparation script's Vite page, where DuckDB-Wasm has its local assets.
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { reprojectFeatureCollection } from '@urban-toolkit/autk-core';
import { duckdbBundles } from 'virtual:autark-db-assets';

export async function taxiContext() {
    const db = new AutkDb();
    try {
        await db.init({ duckdbBundles });
        await db.loadOsm({
            pbfFileUrl: '/usecases/public/data/mnt-administrative-geocode-coastlines.osm.pbf',
            queryArea: { bbox: [-74.15, 40.63, -73.80, 40.92] },
            autoLoadLayers: { layers: ['parks', 'water'] },
        });
        const features = [];
        for (const layer of ['parks', 'water']) {
            const source = await db.getLayer('table_osm_' + layer);
            if (!isVectorFeatureCollection(source)) throw new Error('Expected vector ' + layer);
            const wgs = reprojectFeatureCollection(source, db.getWorkspaceConfiguration().crs, 'EPSG:4326');
            for (const { geometry } of wgs.features) {
                features.push({ type: 'Feature', geometry, properties: { layer } });
            }
        }
        return features;
    } finally {
        await db.destroy();
    }
}
