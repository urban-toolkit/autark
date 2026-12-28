import { ColorMap, lonLatToCrs, WEB_MERCATOR_EXTENT } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent, TILE_SOURCES, type TileSelection } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample, setExampleState } from '../example';

const pickZoom = 15;
const crs = 'EPSG:3857';

// XYZ boundaries are evenly spaced in Web Mercator. Keep a buffer around the
// view so dragging the map does not rebuild the lines on every camera event.
function selectionGrid(map: AutkMap) {
    const toggle = document.querySelector<HTMLInputElement>('#show-grid')!;
    const gridHint = document.getElementById('grid-hint')!;
    const step = 2 * WEB_MERCATOR_EXTENT / 2 ** pickZoom;
    const radius = 64;
    let anchor: [number, number] | undefined;
    let lineWidth = 0;
    function update() {
        const view = map.getView();
        const pixels = view ? 256 * 2 ** (view.zoom - pickZoom) : 0;
        const tooSmall = pixels < 16;
        gridHint.hidden = !toggle.checked || !tooSmall;
        if (!view || !toggle.checked || tooSmall) {
            if (anchor) map.removeLayer('grid');
            anchor = undefined;
            return;
        }
        const [x, y] = lonLatToCrs(crs, view.center.longitude, view.center.latitude);
        if (!anchor || Math.max(Math.abs(x - anchor[0]), Math.abs(y - anchor[1])) > 24 * step) {
            const cx = Math.round(x / step) * step;
            const cy = Math.round(y / step) * step;
            anchor = [cx, cy];
            const lines: number[][][] = [];
            const extent = radius * step;
            for (let i = -radius; i <= radius; i++) {
                const offset = i * step;
                lines.push([[cx + offset, cy - extent], [cx + offset, cy + extent]]);
                lines.push([[cx - extent, cy + offset], [cx + extent, cy + offset]]);
            }
            map.loadCollection('grid', { type: 'polylines', collection: {
                type: 'FeatureCollection',
                features: [{ type: 'Feature', geometry: { type: 'MultiLineString', coordinates: lines }, properties: {} }],
            } });
        } else if (lineWidth === step / pixels) return;
        lineWidth = step / pixels;
        map.updateRenderInfo('grid', {
            color: ColorMap.hexToRgb('#ffffff'), opacity: 0.4, polylinesWidth: lineWidth,
        });
    }
    toggle.disabled = false;
    toggle.onchange = update;
    map.events.on(MapEvent.CAMERA, update);
    update();
}

function tiles(count: number) {
    return `${count} tile${count === 1 ? '' : 's'}`;
}

async function main() {
    const map = new AutkMap(document.querySelector('canvas')!, { crs, pickOn: 'click', showUi: false });
    let timer: ReturnType<typeof setInterval> | undefined;
    onExampleDispose(() => {
        clearInterval(timer);
        map.destroy();
    });
    await map.init();
    map.setView({ center: { longitude: -43.1, latitude: -22.9 }, zoom: 13 });
    map.loadTiles('image', { source: TILE_SOURCES.esriWorldImagery, pickZoom });
    map.updateRenderInfo('image', { isClick: true, isHover: true });
    selectionGrid(map);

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
