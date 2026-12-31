import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';
import { onExampleDispose } from '../example';

const BASE_URL = import.meta.env.BASE_URL;
const BBOX: [number, number, number, number] = [13.030, 47.790, 13.065, 47.815];
export const BUILDINGS = 'table_osm_buildings';
export const DISTRICTS = 'salzburg-districts';

export async function salzburgMap() {
    const db = new AutkDb();
    onExampleDispose(() => { void db.destroy(); });
    await db.init({ duckdbBundles });
    await db.loadOsm({
        pbfFileUrl: `${BASE_URL}data/salzburg.osm.pbf`,
        queryArea: { bbox: BBOX },
        autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
    });

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    onExampleDispose(() => map.destroy());
    await map.init();
    for (const layer of db.getLayersMetadata()) {
        map.loadCollection(layer.name, { collection: await db.getLayer(layer.name), type: layer.type,
            loadConfig: { buildingsZeroHeight: true } });
    }
    // Stadt Salzburg's Stadtteile dataset, grouped by district and cropped to BBOX.
    const response = await fetch(`${BASE_URL}data/salzburg-districts.geojson`);
    if (!response.ok) throw new Error(`Could not load Salzburg districts: HTTP ${response.status}`);
    map.loadCollection(DISTRICTS, { collection: await response.json(), type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo(DISTRICTS, { strokeColor: { r: 25, g: 54, b: 117, alpha: 1 } });
    map.fitBounds();
    map.ui.setAttribution([{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }]);

    return map;
}
