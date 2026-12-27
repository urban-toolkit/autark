import {
    ColorMapDomainStrategy,
    indexFeatures,
    type AutkId,
    lonLatToCrs,
    reprojectFeatureCollection,
} from '@urban-toolkit/autk-core';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { AutkMap } from '@urban-toolkit/autk-map';
import { duckdbBundles } from 'virtual:autark-db-assets';
import type { FeatureCollection, Point } from 'geojson';

// One projected frame for the map, building heights, observer points and distances.
const crs = 'EPSG:32618';
export function position(lon: number, lat: number, z: number): [number, number, number] {
    const [x, y] = lonLatToCrs(crs, lon, lat);
    return [x, y, z];
}

export function points(coordinates: number[][]): FeatureCollection<Point> {
    return {
        type: 'FeatureCollection',
        features: coordinates.map((point) => ({
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: point },
        })),
    };
}

type ContextLayer = 'surface' | 'parks' | 'water';

export async function loadDistrict(workspace?: string, context: ContextLayer[] = []) {
    const db = new AutkDb();
    async function layer(name: string) {
        const collection = await db.getLayer('district_' + name);
        if (!isVectorFeatureCollection(collection)) throw new Error('Expected vector ' + name);
        const source = db.getWorkspaceConfiguration().crs;
        return source === crs ? collection : reprojectFeatureCollection(collection, source, crs);
    }
    async function load() {
        await db.init({ duckdbBundles });
        if (workspace) await db.setWorkspace(workspace, { crs, precisionGrid: 0.01 });
        await db.loadOsm({
            pbfFileUrl: import.meta.env.BASE_URL + 'data/lower_mnt.osm.pbf',
            queryArea: { bbox: [-74.019, 40.7, -74.003, 40.714] },
            outputTableName: 'district',
            autoLoadLayers: { layers: [...context, 'roads', 'buildings'] },
        });
        const background = [];
        for (const type of context) background.push({ type, collection: await layer(type) });
        return { background, buildings: await layer('buildings'), roads: await layer('roads') };
    }
    return load().finally(() => db.destroy());
}

export async function downtown(signal: AbortSignal, options: { workspace?: string; pickOn?: 'click'; context?: ContextLayer[] } = {}) {
    const map = new AutkMap(document.querySelector('canvas')!, { crs, showUi: false, pickOn: options.pickOn });
    signal.addEventListener('abort', () => map.destroy());
    const { background, buildings, roads } = await loadDistrict(options.workspace, options.context);
    signal.throwIfAborted();
    const byId = indexFeatures(buildings);
    const layers = [{ id: 'blocks', type: 'buildings' as const, collection: buildings }];
    const coordinateOrigin = lonLatToCrs(crs, -74.011, 40.707);
    await map.init();
    for (const layer of background) map.loadCollection(layer.type, layer);
    map.loadCollection('roads', { type: 'roads', collection: roads });
    map.updateRenderInfo('roads', { color: { r: 219, g: 226, b: 231, alpha: 1 }, polylinesWidth: 7 });
    map.loadCollection('blocks', layers[0]);
    map.updateRenderInfo('blocks', { color: { r: 170, g: 187, b: 199, alpha: 1 } });
    map.fitBounds();
    map.draw();

    function name(id: AutkId): string {
        const p = byId.get(id)?.properties;
        return String(p?.name || 'Building ' + (p?.building_id ?? id));
    }
    function highlight(selection: AutkId[]) {
        const selected = new Set(selection);
        const collection: typeof buildings = {
            ...buildings,
            features: [...byId.values()].map(f => ({
                ...f,
                properties: { ...f.properties, hit: selected.has(f.autkId) ? 'yes' : 'no' },
            })),
        };
        map.updateColorMap('blocks', {
            colorMap: {
                type: 'categorical',
                colors: ['#abbdc9', '#ed7534'],
                domainSpec: { type: ColorMapDomainStrategy.USER, params: ['no', 'yes'] },
            },
        });
        map.updateThematic('blocks', { collection, property: 'properties.hit' });
        map.updateRenderInfo('blocks', { isColorMap: true });
    }
    let marked = false;
    function mark(observers: number[][]) {
        if (marked) map.removeLayer('sites');
        map.loadCollection('sites', { type: 'points', collection: points(observers) });
        map.updateRenderInfo('sites', { pointSize: 32, color: { r: 16, g: 85, b: 195, alpha: 1 } });
        marked = true;
    }
    return { map, layers, coordinateOrigin, roads, name, highlight, mark };
}
