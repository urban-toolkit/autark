import { ColorMap, ensureAutkIds, isFeatureCollection } from '@urban-toolkit/autk-core';
import type { AutkMap } from '@urban-toolkit/autk-map';

const data = import.meta.env.BASE_URL + 'data/';
export const attribution = ['Contains modified Copernicus Sentinel data 2024',
    { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }, 'NYC Planning'];

async function collection(file: string, signal: AbortSignal) {
    const response = await fetch(data + file, { signal });
    if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status}).`);
    const result = await response.json();
    if (!isFeatureCollection(result)) throw new Error(`Expected a feature collection in ${file}.`);
    return result;
}

export async function loadManhattan(map: AutkMap, signal: AbortSignal) {
    const [boroughs, context, roads] = await Promise.all([
        collection('nyc-boroughs.geojson', signal), collection('taxi-context.geojson', signal),
        collection('mnt_roads.geojson', signal),
    ]);
    signal.throwIfAborted();
    const sourceCrs = 'EPSG:4326';
    map.loadCollection('land', { collection: boroughs, type: 'surface', sourceCrs });
    const areas = ensureAutkIds(context);
    for (const type of ['parks', 'water'] as const) {
        const features = areas.features.filter(f => f.properties?.layer === type);
        map.loadCollection(type, { collection: { ...areas, features }, type, sourceCrs });
    }
    map.loadCollection('streets', { collection: roads, type: 'polylines', sourceCrs });
    map.updateRenderInfo('streets', { color: ColorMap.hexToRgb('#a4a9b2'), polylinesWidth: 14 });
}

export function imageOpacity(map: AutkMap, layer: string) {
    const opacity = document.querySelector<HTMLInputElement>('#opacity')!;
    const percent = document.querySelector<HTMLOutputElement>('#opacity-value')!;
    function applyOpacity() {
        map.updateRenderInfo(layer, { opacity: opacity.valueAsNumber });
        percent.value = `${Math.round(opacity.valueAsNumber * 100)}%`;
        opacity.setAttribute('aria-valuetext', percent.value);
    }
    opacity.oninput = applyOpacity;
    applyOpacity();
    return opacity;
}
