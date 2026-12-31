import { ComputeRender, type RenderObjectMetric } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy, computeGeometryCentroid, getFeature, type AutkId } from '@urban-toolkit/autk-core';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { buildingHeight } from '../autk-map/building-height';
import { onExampleDispose, runExample, setExampleState } from '../example';
import { points } from './downtown';

const crs = 'EPSG:32618'; // UTM zone 18N, in meters.
const layer = 'Visible in sampled views (%)';
const directions = 36;

async function loadBuildings(map: AutkMap) {
    const db = new AutkDb();
    try {
        await db.init({ duckdbBundles });
        await db.setWorkspace('downtown', { crs, precisionGrid: 0.01 });
        await db.loadOsm({
            pbfFileUrl: `${import.meta.env.BASE_URL}data/lower_mnt.osm.pbf`,
            queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
            autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
        });
        for (const type of ['surface', 'parks', 'water', 'roads'] as const) {
            map.loadCollection(type, { collection: await db.getLayer('table_osm_' + type), type });
        }
        const buildings = await db.getLayer('table_osm_buildings');
        if (!isVectorFeatureCollection(buildings)) throw new Error('Expected building geometry.');
        map.loadCollection(layer, { collection: buildings, type: 'buildings' });
        return buildings;
    } finally {
        await db.destroy();
    }
}

async function main(): Promise<void> {
    const map = new AutkMap(document.querySelector('canvas')!, { crs });
    let version = 0;
    onExampleDispose(() => { version++; map.destroy(); });
    await map.init();
    const buildings = await loadBuildings(map);
    map.updateColorMap(layer, {
        colorMap: { domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 100] } },
    });
    map.updateRenderInfo(layer, { isColorMap: false, isClick: true, opacity: 0.92 });
    map.ui.setAttribution([{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }]);

    async function analyze(id: AutkId, request: number): Promise<void> {
        const observer = getFeature(buildings, id)!;
        const center = computeGeometryCentroid(observer.geometry);
        const { tallest } = buildingHeight(observer);
        if (!center || !tallest) {
            map.setSelection(layer, []);
            setExampleState('ready', 'No usable building geometry or height. Try another building.');
            return;
        }

        setExampleState('loading', 'Sampling views…');
        const [x, y] = center;
        const height = tallest.meters;
        // Use 3.4 m to choose a sample count, then space the views from ground to roof.
        const count = Math.max(1, Math.round(height / 3.4));
        const viewpoints = points(Array.from({ length: count }, (_, i) => [
            x, y, count === 1 ? Math.min(height, 1.7) : height * i / (count - 1),
        ]));
        // The observer sits inside the source building. Only its neighbors can obstruct the view.
        const neighbors = { ...buildings, features: buildings.features.filter(f => f.autkId !== id) };
        const result = await new ComputeRender().run({
            layers: [{ id: 'neighbors', type: 'buildings', collection: neighbors }],
            viewpoints: { collection: viewpoints, sampling: { directions } },
            aggregation: { type: 'objects' },
        });
        if (request !== version) return;

        // Objects absent at a given height contribute zero to the mean.
        const totals = new Map<AutkId, number>();
        for (const point of result.features) {
            const objects: Record<string, RenderObjectMetric> = point.properties!.compute.render.objects;
            for (const { autkId, sampleRatio } of Object.values(objects)) {
                totals.set(autkId, (totals.get(autkId) ?? 0) + sampleRatio);
            }
        }
        const collection = {
            ...buildings,
            features: buildings.features.map(f => ({
                ...f,
                properties: { ...f.properties, visiblePercent: 100 * (totals.get(f.autkId) ?? 0) / count },
            })),
        };
        map.updateThematic(layer, { collection, property: 'properties.visiblePercent' });
        map.updateRenderInfo(layer, { isColorMap: true });
        setExampleState('ready', `${totals.size} visible buildings · ${(count * directions).toLocaleString('en-US')} views`);
    }

    map.events.on(MapEvent.CLICK, ({ kind, layerId, selection }) => {
        if (kind !== 'feature') return;
        if (layerId !== layer) return;
        const request = ++version;
        map.updateRenderInfo(layer, { isColorMap: false });
        if (!selection.length) {
            setExampleState('ready', 'Interactive map');
            return;
        }
        const id = selection[selection.length - 1];
        map.setSelection(layer, [id]);
        void analyze(id, request).catch(error => {
            if (request !== version) return;
            console.error(error);
            map.setSelection(layer, []);
            setExampleState('error', 'Could not measure visibility. Try another building.');
        });
    });
    map.fitBounds();
    map.draw();
}

void runExample(main);
