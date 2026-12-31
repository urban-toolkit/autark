import { ColorMap, ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource, MapEvent } from '@urban-toolkit/autk-map';
import { onExampleDispose } from '../example';
import { attribution, imageOpacity, loadManhattan } from './sentinel-context';

const data = import.meta.env.BASE_URL + 'data/';
const layer = 'Sentinel-2 · DN';
const center = { longitude: -73.9665, latitude: 40.7812 };
const zoom = 13.5;
const names = ['Blue', 'Green', 'Red', 'Near infrared'];

export async function satellite(
    settings?: () => { band: string; palette: string },
    formatPixel?: (point: [number, number], value: number | null) => string,
) {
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
    map.setView({ center, zoom });
    const [source] = await Promise.all([
        createCogTileSource({ url: data + 'manhattan-sentinel.tif', attribution }),
        loadManhattan(map, signal),
    ]);
    signal.throwIfAborted();
    map.loadTiles(layer, { source });
    map.setLayerOrder(['land', 'parks', 'water', 'streets', layer, 'sample']);

    const palette = document.querySelector<HTMLSelectElement>('#tile-palette')!;
    const band = document.querySelector<HTMLSelectElement>('#tile-band')!;
    const output = document.querySelector<HTMLOutputElement>('#sample-values')!;
    const readCenter = document.querySelector<HTMLButtonElement>('#sample-center');
    let pixel: { point: [number, number]; values: (number | null)[] } | null = null;

    function showValues() {
        if (!pixel) return;
        const active = Number(settings?.().band ?? band.value);
        if (formatPixel) {
            output.value = formatPixel(pixel.point, pixel.values[active]);
            return;
        }
        output.replaceChildren(...pixel.values.map((value, i) => {
            const item = document.createElement(i === active ? 'strong' : 'span');
            item.textContent = `${names[i]} ${value ?? 'NoData'}`;
            return item;
        }));
    }
    function applyBand() {
        map.updateRasterBand(layer, { band: Number(settings?.().band ?? band.value) });
        showValues();
    }
    function applyPalette() {
        map.updateColorMap(layer, { colorMap: {
            interpolator: (settings?.().palette ?? palette.value) === 'magma' ? ColorMapInterpolator.SEQ_MAGMA : ColorMapInterpolator.SEQ_VIRIDIS,
            domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 5500] },
        } });
    }
    applyPalette();
    map.updateRenderInfo(layer, { isColorMap: true });
    applyBand();
    const opacity = !settings && document.getElementById('opacity') ? imageOpacity(map, layer) : undefined;
    if (!settings) {
        band.onchange = applyBand;
        palette.onchange = applyPalette;
    }

    // Point radii use map units. Keep the sample visible without covering a larger area on zoom.
    function sizeMarker() {
        if (!pixel) return;
        const pointSize = 72 * 2 ** (zoom - (map.getView()?.zoom ?? zoom));
        map.updateRenderInfo('sample', { pointSize, color: ColorMap.hexToRgb('#ff493d') });
    }
    map.events.on(MapEvent.CAMERA, sizeMarker);
    async function sample(point: [number, number] | null) {
        query?.abort();
        if (pixel) map.removeLayer('sample');
        pixel = null;
        if (!point) { output.value = 'Outside the ground plane'; return; }
        output.value = 'Reading pixel…';
        query = new AbortController();
        const request = query.signal;
        try {
            const result = await source.identify(...point, request);
            if (request.aborted) return;
            if (!result) { output.value = 'Outside the image'; return; }
            map.loadCollection('sample', { type: 'points', sourceCrs: 'EPSG:4326', collection: {
                type: 'FeatureCollection',
                features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {} }],
            } });
            pixel = { point, values: result };
            sizeMarker();
            showValues();
        } catch {
            if (!request.aborted) output.value = 'Could not read this pixel.';
        }
    }
    if (readCenter) readCenter.onclick = () => void sample(map.screenToLonLat(canvas.clientWidth / 2, canvas.clientHeight / 2));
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
    for (const control of [band, palette, opacity, readCenter]) if (control) control.disabled = false;
    return { map, layer, applyBand, applyPalette, readSample: () => pixel?.values ?? null };
}
