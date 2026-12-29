import { ColorMap, lonLatToCrs, WEB_MERCATOR_EXTENT } from '@urban-toolkit/autk-core';
import { MapEvent, type AutkMap } from '@urban-toolkit/autk-map';

// XYZ boundaries are evenly spaced in Web Mercator. Keep a buffer around the
// view so dragging the map does not rebuild the lines on every camera event.
export function selectionGrid(map: AutkMap, pickZoom: number) {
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
        const [x, y] = lonLatToCrs('EPSG:3857', view.center.longitude, view.center.latitude);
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
