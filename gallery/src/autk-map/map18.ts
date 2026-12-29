import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource, MapEvent, type TileIndex, type TileSelection } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample } from '../example';
import { selectionGrid } from './selection-grid';
import { attribution, imageOpacity, loadManhattan } from './sentinel-context';

const data = import.meta.env.BASE_URL + 'data/';
const layer = 'Sentinel-2 · DN';
const pickZoom = 14;
const maxDN = 5500;

type Summary = TileIndex & { count: number; sums: number[] };

async function main() {
    const map = new AutkMap(document.querySelector('canvas')!, {
        crs: 'EPSG:3857', pickOn: 'click', showUi: { legend: true },
        legendContainer: document.getElementById('legend')!,
    });
    const lifetime = new AbortController();
    const { signal } = lifetime;
    onExampleDispose(() => {
        lifetime.abort();
        map.destroy();
    });
    await map.init();
    signal.throwIfAborted();
    map.setView({ center: { longitude: -73.9665, latitude: 40.7812 }, zoom: 13.7 });
    // The local crop is small enough to serve all tile reads from one download.
    const [image, response] = await Promise.all([
        fetch(data + 'manhattan-sentinel.tif', { signal }),
        fetch(data + 'manhattan-sentinel-tiles.json', { signal }),
        loadManhattan(map, signal),
    ]);
    if (!response.ok) throw new Error('Could not load the tile summaries.');
    if (!image.ok) throw new Error('Could not load the Sentinel-2 image.');
    const summaries: Summary[] = await response.json();
    const blob = await image.blob();
    signal.throwIfAborted();
    const url = URL.createObjectURL(blob);
    onExampleDispose(() => URL.revokeObjectURL(url));
    const source = await createCogTileSource({ url, attribution });
    signal.throwIfAborted();
    map.loadTiles(layer, { source, pickZoom });
    map.setLayerOrder(['land', 'parks', 'water', 'streets', layer, 'grid']);
    map.updateColorMap(layer, { colorMap: {
        interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
        domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, maxDN] },
    } });
    map.updateRenderInfo(layer, { isColorMap: true, isClick: true, isHover: true });
    const opacity = imageOpacity(map, layer);
    selectionGrid(map, pickZoom);

    const bands = document.querySelector<HTMLFieldSetElement>('#bands')!;
    const rows = [...bands.querySelectorAll('label')];
    function applyBand() {
        const input = bands.querySelector<HTMLInputElement>('input:checked')!;
        map.updateRasterBand(layer, { band: Number(input.value) });
    }
    bands.onchange = applyBand;
    applyBand();

    const output = document.querySelector<HTMLOutputElement>('#tile-count')!;
    const pixels = document.getElementById('pixels')!;
    const clear = document.querySelector<HTMLButtonElement>('#clear-tiles')!;
    const restore = document.querySelector<HTMLButtonElement>('#restore-tiles')!;
    let saved: TileSelection | undefined;
    function show(selection?: TileSelection) {
        const size = selection?.size ?? 0;
        if (size) saved = selection;
        clear.disabled = !size;
        restore.disabled = !saved || !!size;
        output.value = size ? `${size} tile${size === 1 ? '' : 's'} selected` : 'Whole image';

        // Edge tiles contain fewer pixels. Combine their original sums before dividing.
        const region = selection?.size ? summaries.filter(tile => selection.has(tile)) : summaries;
        const count = region.reduce((total, tile) => total + tile.count, 0);
        pixels.textContent = count ? `${count.toLocaleString('en-US')} valid pixels · 10 m` : 'No valid pixels in this selection';
        rows.forEach((row, band) => {
            const sum = region.reduce((total, tile) => total + tile.sums[band], 0);
            const mean = count ? sum / count : 0;
            row.querySelector('strong')!.textContent = count ? Math.round(mean).toLocaleString('en-US') : '—';
            row.style.setProperty('--share', `${100 * mean / maxDN}%`);
        });
    }
    map.events.on(MapEvent.CLICK, event => {
        if (event.kind === 'tile' && event.layerId === layer) show(event.selection);
    });
    clear.onclick = () => {
        map.setSelection(layer, []);
        show();
    };
    restore.onclick = () => {
        if (!saved) return;
        map.setSelection(layer, saved);
        show(saved);
    };
    show();
    map.draw();
    while (!signal.aborted) {
        const stats = map.getTileStats(layer);
        if (stats?.idle && stats.selectedTiles) {
            if (stats.missingTiles) throw new Error('Some tiles could not be loaded.');
            opacity.disabled = false;
            bands.disabled = false;
            return;
        }
        await new Promise(requestAnimationFrame);
    }
}

void runExample(main);
