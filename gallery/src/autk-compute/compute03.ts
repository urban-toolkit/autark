import { ComputeRender } from '@urban-toolkit/autk-compute';
import {
    ColorMapDomainStrategy, computeBoundingBox, getFeature, TriangulatorBuildingWithWindows, type AutkId,
} from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import type { FeatureCollection } from 'geojson';
import { onExampleDispose, runExample } from '../example';
import { buildingHeight } from '../autk-map/building-height';
import { clip, floors, tileSize, weights } from './view-score';
import { crs, loadCity, windowScene, type City } from './window-scene';

const windows = 'Window view score';

function frameBuilding(map: AutkMap, building: FeatureCollection, buildings: City['buildings'], height: number): void {
    const bounds = computeBoundingBox(building)!;
    const [ox, oy] = map.layerManager.origin;
    const x = (bounds.minLon + bounds.maxLon) / 2 - ox;
    const y = (bounds.minLat + bounds.maxLat) / 2 - oy;
    const span = Math.hypot(bounds.maxLon - bounds.minLon, bounds.maxLat - bounds.minLat);
    const aspect = map.canvas.clientWidth / map.canvas.clientHeight;
    const distance = 1.8 * Math.max(span / Math.min(1, aspect), height + span * 0.45);
    const z = height / 2;
    // Hide foreground buildings only in the close-up. They still block the window views in Compute.
    const foreground = buildings.features.filter(f => {
        const box = computeBoundingBox(f.geometry);
        return box && box.minLat <= bounds.maxLat && box.maxLat >= y + oy - distance &&
            box.maxLon >= bounds.minLon && box.minLon <= bounds.maxLon;
    });
    map.setSkipped('buildings', foreground.map(f => f.autkId));
    map.camera.resetCamera([0, 0, 1], [x, y, z], [x, y - distance * 0.86, z + distance * 0.51]);
}

function text(id: string, value: string): void {
    document.getElementById(id)!.textContent = value;
}

async function main(): Promise<void> {
    const map = new AutkMap(document.querySelector('canvas')!, { crs });
    let version = 0;
    onExampleDispose(() => { version++; map.destroy(); });
    await map.init();
    const city = await loadCity();
    const { buildings } = city;
    for (const type of ['surface', 'parks', 'water', 'roads', 'buildings'] as const) {
        map.loadCollection(type, { collection: city[type], type });
    }
    const reset = document.querySelector<HTMLButtonElement>('#reset-view')!;
    text('weights', `Water ${weights.water * 100}% · Parks ${weights.parks * 100}% · Sky ${weights.sky * 100}%`);

    function creditMap(): void {
        map.ui.setAttribution([{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }]);
    }

    function clear(message = 'Double-click a building to compare its window views.'): void {
        version++;
        map.removeLayer(windows);
        map.setSkipped('buildings', []);
        map.setSelection('buildings', []);
        map.updateRenderInfo('buildings', { isClick: true, opacity: 0.94 });
        creditMap();
        map.fitBounds();
        map.draw();
        reset.disabled = true;
        text('info-title', 'Pick a building');
        text('info-help', message);
        for (const id of ['building-height', 'count', 'water', 'parks', 'sky', 'score']) text('info-' + id, '—');
    }

    async function analyze(id: AutkId, request: number): Promise<void> {
        const picked = getFeature(buildings, id);
        if (!picked) return clear();
        const { tallest } = buildingHeight(picked);
        if (!tallest) return clear('No usable height data. Try another building.');
        reset.disabled = false;
        text('info-title', picked.properties?.name || `Building ${picked.id ?? id}`);
        text('info-help', 'Calculating window views…');
        text('info-building-height', `${tallest.meters.toFixed(1)} m${tallest.estimated ? ' (est.)' : ''}`);
        for (const key of ['count', 'water', 'parks', 'sky', 'score']) text('info-' + key, '—');

        const { building, scene } = windowScene(city, picked);
        const result = await new ComputeRender().run({
            layers: scene,
            viewpoints: { collection: building, strategy: { type: 'building-windows', floors } },
            aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
            camera: { clip }, tileSize,
        });
        if (request !== version) return;
        const count = result.features.length;
        if (!count) return clear('No window samples. Try another building.');

        const scores = new Map<string, number>();
        const total = { water: 0, parks: 0, sky: 0, score: 0 };
        for (const window of result.features) {
            const { water, parks, sky } = window.properties!.compute.render.classes;
            const score = water * weights.water + parks * weights.parks + sky * weights.sky;
            scores.set(window.properties!.windowId, score);
            total.water += water;
            total.parks += parks;
            total.sky += sky;
            total.score += score;
        }

        const [geometry, components] = TriangulatorBuildingWithWindows.buildMesh(building, map.layerManager.origin, floors);
        const thematic = components.map(({ featureId }) => {
            const score = scores.get(String(featureId));
            return { value: score ?? 0, valid: score === undefined ? 0 : 1 };
        });
        map.removeLayer(windows);
        map.updateRenderInfo('buildings', { opacity: 0.58 });
        map.loadMesh(windows, { geometry, components, thematic, type: 'buildings' });
        map.updateColorMap(windows, {
            colorMap: { domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [5, 95] } },
        });
        map.updateRenderInfo(windows, { isColorMap: true });
        creditMap();
        frameBuilding(map, building, buildings, tallest.meters);
        map.draw();

        text('info-help', `Averages over ${floors} sampled levels per facade and three directions per window.`);
        text('info-count', count.toLocaleString('en-US'));
        for (const key of ['water', 'parks', 'sky'] as const) {
            text('info-' + key, (100 * total[key] / count).toFixed(1) + '%');
        }
        text('info-score', (total.score / count).toFixed(3));
    }

    map.events.on(MapEvent.CLICK, ({ kind, selection, layerId }) => {
        if (kind !== 'feature') return;
        if (layerId !== 'buildings') return;
        if (!selection.length) return clear();
        const id = selection[selection.length - 1];
        if (selection.length > 1) map.setSelection('buildings', [id]);
        const request = ++version;
        void analyze(id, request).catch(error => {
            if (request !== version) return;
            console.error(error);
            clear('Unable to calculate window views. Try another building.');
        });
    });
    reset.addEventListener('click', () => clear());
    clear();
}

void runExample(main);
