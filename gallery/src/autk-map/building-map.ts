import { indexFeatures } from '@urban-toolkit/autk-core';
import { onExampleDispose } from '../example';
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';
import { buildingHeight } from './building-height';

const BASE_URL = import.meta.env.BASE_URL;
export const LAYER = 'table_osm_buildings';

export async function buildingMap() {
    const db = new AutkDb();
    onExampleDispose(() => { void db.destroy(); });
    await db.init({ duckdbBundles });
    await db.loadOsm({
        pbfFileUrl: `${BASE_URL}data/lower_mnt.osm.pbf`,
        queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
        autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
    });
    const buildings = await db.getLayer(LAYER);

    const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
    if (new URLSearchParams(window.location.search).has('transform')) {
        const stage = canvas.parentElement!;
        stage.style.transformOrigin = 'top left';
        stage.style.transform = 'translate(12px, 8px) scale(0.8)';
    }
    const map = new AutkMap(canvas, { showUi: false, pickOn: 'click' });
    onExampleDispose(() => map.destroy());
    await map.init();
    for (const layer of db.getLayersMetadata()) {
        map.loadCollection(layer.name, { collection: layer.name === LAYER ? buildings : await db.getLayer(layer.name), type: layer.type });
    }
    map.updateRenderInfo(LAYER, { isClick: true, isHover: true });
    const byId = indexFeatures(buildings);
    map.setTooltip(LAYER, id => {
        const feature = byId.get(id);
        if (!feature) return null;
        const name = feature.properties?.name;
        const { tallest } = buildingHeight(feature);
        const title = typeof name === 'string' && name.trim() ? name.trim() : `Building ${feature.id ?? id}`;
        if (!tallest) return title;
        return `${title}\n${tallest.meters.toFixed(1)} m · ${tallest.estimated ? 'Estimated from floors' : 'Reported height'}`;
    });
    map.fitBounds();

    return { map, buildings, byId };
}
