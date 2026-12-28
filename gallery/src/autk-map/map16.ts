import { ColorMap, ColorMapDomainStrategy, ColorMapInterpolator, ensureAutkIds, isFeatureCollection } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource, MapEvent } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample } from '../example';

const data = import.meta.env.BASE_URL + 'data/';
const layer = 'Sentinel-2 · DN';
const center = { longitude: -73.9665, latitude: 40.7812 };
const zoom = 13.5;
const names = ['Blue', 'Green', 'Red', 'Near infrared'];

async function collection(file: string, signal: AbortSignal) {
    const response = await fetch(data + file, { signal });
    if (!response.ok) throw new Error(`Could not load ${file} (HTTP ${response.status}).`);
    const result = await response.json();
    if (!isFeatureCollection(result)) throw new Error(`Expected a feature collection in ${file}.`);
    return result;
}

async function main() {
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas, {
        showUi: { legend: true }, legendContainer: document.getElementById('legend')!,
    });
    const lifetime = new AbortController();
    let query: AbortController | undefined;
    const { signal } = lifetime;
    onExampleDispose(() => {
        lifetime.abort();
        query?.abort();
        map.destroy();
    });
    await map.init();
    signal.throwIfAborted();
    const [source, boroughs, context, roads] = await Promise.all([
        createCogTileSource({
            url: data + 'manhattan-sentinel.tif',
            attribution: ['Contains modified Copernicus Sentinel data 2024',
                { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }, 'NYC Planning'],
        }),
        collection('nyc-boroughs.geojson', signal), collection('taxi-context.geojson', signal),
        collection('mnt_roads.geojson', signal),
    ]);

    signal.throwIfAborted();
    map.setView({ center, zoom });
    const sourceCrs = 'EPSG:4326';
    map.loadCollection('land', { collection: boroughs, type: 'surface', sourceCrs });
    const areas = ensureAutkIds(context);
    for (const type of ['parks', 'water'] as const) {
        const features = areas.features.filter(f => f.properties?.layer === type);
        map.loadCollection(type, { collection: { ...areas, features }, type, sourceCrs });
    }
    map.loadCollection('streets', { collection: roads, type: 'polylines', sourceCrs });
    map.updateRenderInfo('streets', { color: ColorMap.hexToRgb('#a4a9b2'), polylinesWidth: 14 });
    map.loadTiles(layer, { source });
    map.setLayerOrder(['land', 'parks', 'water', 'streets', layer, 'sample']);

    const palette = document.querySelector<HTMLSelectElement>('#tile-palette')!;
    const band = document.querySelector<HTMLSelectElement>('#tile-band')!;
    const opacity = document.querySelector<HTMLInputElement>('#opacity')!;
    const percent = document.querySelector<HTMLOutputElement>('#opacity-value')!;
    const output = document.querySelector<HTMLOutputElement>('#sample-values')!;
    const readCenter = document.querySelector<HTMLButtonElement>('#sample-center')!;
    let values: (number | null)[] | null = null;

    function showValues() {
        if (!values) return;
        output.replaceChildren(...values.map((value, i) => {
            const item = document.createElement(i === band.selectedIndex ? 'strong' : 'span');
            item.textContent = `${names[i]} ${value ?? 'NoData'}`;
            return item;
        }));
    }
    function applyBand() {
        map.updateRasterBand(layer, { band: Number(band.value) });
        showValues();
    }
    function applyPalette() {
        map.updateColorMap(layer, { colorMap: {
            interpolator: palette.value === 'magma' ? ColorMapInterpolator.SEQ_MAGMA : ColorMapInterpolator.SEQ_VIRIDIS,
            domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 5500] },
        } });
    }
    function applyOpacity() {
        map.updateRenderInfo(layer, { opacity: opacity.valueAsNumber });
        percent.value = `${Math.round(opacity.valueAsNumber * 100)}%`;
        opacity.setAttribute('aria-valuetext', percent.value);
    }
    applyPalette();
    map.updateRenderInfo(layer, { isColorMap: true });
    applyBand();
    applyOpacity();
    band.onchange = applyBand;
    palette.onchange = applyPalette;
    opacity.oninput = applyOpacity;

    // Point radii use map units. Keep the sample visible without covering a larger area on zoom.
    function sizeMarker() {
        if (!values) return;
        const pointSize = 72 * 2 ** (zoom - (map.getView()?.zoom ?? zoom));
        map.updateRenderInfo('sample', { pointSize, color: ColorMap.hexToRgb('#ff493d') });
    }
    map.events.on(MapEvent.CAMERA, sizeMarker);
    async function sample(point: [number, number] | null) {
        query?.abort();
        if (values) map.removeLayer('sample');
        values = null;
        if (!point) { output.value = 'Outside the ground plane'; return; }
        output.value = 'Reading pixel…';
        query = new AbortController();
        const request = query.signal;
        try {
            const result = await source.identify(...point, request);
            if (request.aborted) return;
            if (!result) { output.value = 'Outside the image'; return; }
            map.loadCollection('sample', { type: 'points', sourceCrs, collection: {
                type: 'FeatureCollection',
                features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {} }],
            } });
            values = result;
            sizeMarker();
            showValues();
        } catch {
            if (!request.aborted) output.value = 'Could not read this pixel.';
        }
    }
    readCenter.onclick = () => void sample(map.screenToLonLat(canvas.clientWidth / 2, canvas.clientHeight / 2));
    // Observe taps before Map consumes the pointer events for navigation.
    let press: PointerEvent | undefined;
    const options = { capture: true, signal };
    window.addEventListener('pointerdown', event => {
        press = event.target === canvas && event.isPrimary && event.button === 0 ? event : undefined;
    }, options);
    window.addEventListener('pointermove', event => {
        if (press && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 5) press = undefined;
    }, options);
    window.addEventListener('pointercancel', () => { press = undefined; }, options);
    window.addEventListener('pointerup', event => {
        if (press?.pointerId !== event.pointerId) return;
        press = undefined;
        if (event.target !== canvas) return;
        const rect = canvas.getBoundingClientRect();
        void sample(map.screenToLonLat(event.clientX - rect.left, event.clientY - rect.top));
    }, options);

    map.draw();
    await sample([center.longitude, center.latitude]);
    while (!signal.aborted) {
        const stats = map.getTileStats(layer);
        if (stats?.idle && stats.selectedTiles) {
            if (stats.missingTiles) throw new Error('Some tiles could not be loaded.');
            break;
        }
        await new Promise(requestAnimationFrame);
    }
    signal.throwIfAborted();
    for (const control of [band, palette, opacity, readCenter]) control.disabled = false;
}

void runExample(main);
