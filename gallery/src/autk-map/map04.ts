import { indexFeatures, getFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { onExampleDispose, runExample } from '../example';
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import type { FeatureCollection, Geometry } from 'geojson';
import { buildingHeight, summarizeHeights } from './building-height';

const BASE_URL = import.meta.env.BASE_URL;
const LAYER = 'table_osm_buildings';

function text(id: string, value: string): void {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

function summarize(buildings: FeatureCollection<Geometry | null>, ids: AutkId[]): void {
    const selected = getFeatures(buildings, ids);
    const { reported, estimated, tallest, average, skipped } = summarizeHeights(selected);
    const height = (meters: number | null) => meters === null ? '—' : `${meters.toFixed(1)} m`;

    text('info-title', selected.length === 0 ? 'No buildings selected' : `${selected.length} ${selected.length === 1 ? 'building' : 'buildings'}`);
    text('agg-reported', String(reported));
    text('agg-estimated', String(estimated));
    text('agg-tallest', height(tallest));
    text('agg-average', height(average));
    text('selection-status', selected.length === 0 ? 'No selection'
        : `${selected.length} selected · ${skipped} ${skipped === 1 ? 'part' : 'parts'} skipped`);
    document.querySelector<HTMLButtonElement>('#clear-selection')!.disabled = selected.length === 0;
}

async function main(): Promise<void> {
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

    // Picking toggles ids, so repeated clicks accumulate a selection.
    map.events.on(MapEvent.CLICK, ({ kind, selection, layerId }) => {
        if (kind !== 'feature') return;
        if (layerId === LAYER) summarize(buildings, selection);
    });
    document.querySelector('#clear-selection')!.addEventListener('click', () => {
        map.setSelection(LAYER, []);
        summarize(buildings, []);
    });

    map.draw();
    summarize(buildings, []);
}
void runExample(main);
