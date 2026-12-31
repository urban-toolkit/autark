import { AutkMap, MapEvent, TILE_SOURCES, type TileSelection } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample, setExampleState } from '../example';
import { selectionGrid } from './selection-grid';

const pickZoom = 15;

function tiles(count: number) {
    return `${count} tile${count === 1 ? '' : 's'}`;
}

async function main() {
    const map = new AutkMap(document.querySelector('canvas')!, { crs: 'EPSG:3857', pickOn: 'click', showUi: false });
    let timer: ReturnType<typeof setInterval> | undefined;
    onExampleDispose(() => {
        clearInterval(timer);
        map.destroy();
    });
    await map.init();
    map.setView({ center: { longitude: -43.1, latitude: -22.9 }, zoom: 13 });
    map.loadTiles('image', { source: TILE_SOURCES.esriWorldImagery, pickZoom });
    map.updateRenderInfo('image', { isClick: true, isHover: true });
    selectionGrid(map, pickZoom);

    document.getElementById('selection-zoom')!.textContent = String(pickZoom);
    const output = document.querySelector<HTMLOutputElement>('#tile-count')!;
    const blocks = document.getElementById('block-count')!;
    const last = document.getElementById('last-tile')!;
    const savedStatus = document.getElementById('saved-status')!;
    const save = document.querySelector<HTMLButtonElement>('#save-tiles')!;
    const clear = document.querySelector<HTMLButtonElement>('#clear-tiles')!;
    const restore = document.querySelector<HTMLButtonElement>('#restore-tiles')!;
    let current: TileSelection | undefined;
    let saved: TileSelection | undefined;
    function show(selection?: TileSelection) {
        current = selection;
        output.value = `${tiles(selection?.size ?? 0)} selected`;
        blocks.textContent = String(selection ? [...selection.blocks()].length : 0);
        clear.disabled = !current?.size;
        save.disabled = !current?.size || current === saved;
        restore.disabled = !saved || current === saved;
    }
    map.events.on(MapEvent.CLICK, event => {
        if (event.kind !== 'tile' || event.layerId !== 'image') return;
        const { hit, selection } = event;
        last.textContent = hit ? `${hit.z} / ${hit.x} / ${hit.y}` : '—';
        show(selection);
    });
    save.onclick = () => {
        if (!current?.size) return;
        saved = current;
        savedStatus.textContent = `Saved ${tiles(saved.size)} until reload`;
        show(saved);
    };
    clear.onclick = () => {
        map.setSelection('image', []);
        show();
    };
    restore.onclick = () => {
        if (!saved) return;
        map.setSelection('image', saved);
        show(saved);
    };

    map.draw();
    const zoom = document.getElementById('imagery-zoom')!;
    const hint = document.getElementById('click-size')!;
    const status = document.getElementById('map-status')!;
    // Display density and tile limits affect the rendered zoom independently of the camera.
    timer = setInterval(() => {
        const stats = map.getTileStats('image');
        if (stats?.zoom == null) return;
        if (zoom.textContent !== String(stats.zoom)) {
            zoom.textContent = String(stats.zoom);
            const side = 2 ** Math.max(0, pickZoom - stats.zoom);
            hint.textContent = side === 1 ? 'Each click covers one tile.'
                : side > 1024 ? 'Zoom in to select tiles.'
                : `Each click covers ${side} × ${side} tiles.`;
        }
        if (!stats.idle) return;
        const message = stats.missingTiles ? 'Some tiles could not be loaded.' : 'Interactive map';
        if (status.textContent !== message) setExampleState(stats.missingTiles ? 'error' : 'ready', message);
    }, 100);
}

void runExample(main, true);
