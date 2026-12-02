import { onExampleDispose, runExample } from '../example';
import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { AutkMap, RegionDrawer, RegionDrawerEvent } from '@urban-toolkit/autk-map';
import type { DrawTool } from '@urban-toolkit/autk-map';
import type { Feature, FeatureCollection, LineString, Polygon } from 'geojson';

const BASE_URL = (import.meta as any).env.BASE_URL;
const HELP: Record<DrawTool, string> = {
    none: 'Drag to pan · Scroll to zoom · Choose a tool to draw',
    polygon: 'Click the vertices · Double-click, press Enter, or click the first vertex to finish · Escape cancels',
    rectangle: 'Drag a rectangle · Scroll to zoom',
    arrow: 'Drag from where the arrow starts to where it ends · Scroll to zoom',
};

type Shape = { kind: 'region'; ring: [number, number][] } | { kind: 'arrow'; from: [number, number]; to: [number, number] };

const degrees = ([lon, lat]: [number, number]) => `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;

async function main(): Promise<void> {
    const zones: FeatureCollection = await fetch(`${BASE_URL}data/taxi-gallery-zones.geojson`).then(response => response.json());
    const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false });
    await map.init();
    map.loadCollection('zones', { collection: zones, sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('zones', { opacity: 0.5, showBorders: true });
    const [x0, y0] = lonLatToCrs(map.workspaceCrs, -74.03, 40.69);
    const [x1, y1] = lonLatToCrs(map.workspaceCrs, -73.9, 40.82);
    map.fitBounds([x0, y0, x1, y1]);

    // The drawer reports finished shapes in longitude and latitude; this page keeps them and shows them as layers.
    const drawer = new RegionDrawer(map, canvas.parentElement!, { color: () => '#c2410c' });
    onExampleDispose(() => {
        drawer.destroy();
        map.destroy();
    });
    const shapes: Shape[] = [];
    drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => { shapes.push({ kind: 'region', ring }); show(); });
    drawer.events.on(RegionDrawerEvent.ARROW, ({ from, to }) => { shapes.push({ kind: 'arrow', from, to }); show(); });

    const layers = new Set<string>();
    const replace = (id: string, collection: FeatureCollection, type: 'polygons' | 'polylines') => {
        if (layers.delete(id)) map.removeLayer(id);
        if (!collection.features.length) return;
        map.loadCollection(id, { collection, type, sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo(id, type === 'polygons'
            ? { color: { r: 194, g: 65, b: 12, alpha: 1 }, opacity: 0.45, showBorders: true }
            : { color: { r: 194, g: 65, b: 12, alpha: 1 }, opacity: 1, polylinesWidth: 60 });
        layers.add(id);
    };
    const show = () => {
        const regions: Feature<Polygon>[] = shapes.flatMap(s => s.kind === 'region'
            ? [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [s.ring] }, properties: {} }] : []);
        const arrows: Feature<LineString>[] = shapes.flatMap(s => s.kind === 'arrow'
            ? [{ type: 'Feature', geometry: { type: 'LineString', coordinates: [s.from, s.to] }, properties: {} }] : []);
        replace('drawn-regions', { type: 'FeatureCollection', features: regions }, 'polygons');
        replace('drawn-arrows', { type: 'FeatureCollection', features: arrows }, 'polylines');
        map.draw();

        const list = document.getElementById('shape-list')!;
        list.replaceChildren(...shapes.map(s => {
            const item = document.createElement('li');
            item.textContent = s.kind === 'region'
                ? `Region · ${s.ring.length - 1} corners · first at ${degrees(s.ring[0])}`
                : `Arrow · from ${degrees(s.from)} to ${degrees(s.to)}`;
            return item;
        }));
        document.getElementById('shape-empty')!.hidden = shapes.length > 0;
        document.querySelector<HTMLButtonElement>('#undo-shape')!.disabled = shapes.length === 0;
        document.querySelector<HTMLButtonElement>('#clear-shapes')!.disabled = shapes.length === 0;
    };

    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach(button => button.addEventListener('click', () => {
        const tool = button.dataset.tool as DrawTool;
        drawer.setTool(tool);
        document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
        document.getElementById('tool-help')!.textContent = HELP[tool];
    }));
    document.querySelector('#undo-shape')!.addEventListener('click', () => { shapes.pop(); show(); });
    document.querySelector('#clear-shapes')!.addEventListener('click', () => { shapes.length = 0; show(); });

    map.draw();
    show();
}
void runExample(main);
