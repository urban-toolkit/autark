import type { FeatureCollection } from 'geojson';
import { expect, test, vi } from 'vitest';
import { RegionDrawer, type DrawTool, type RegionDrawerOptions } from '../../../../src/region-drawer';
import { mapCase, type Scene } from '../../../fixtures/map-scene';

type XY = [number, number];

const square = (half: number, properties = {}): FeatureCollection => ({ type: 'FeatureCollection', features: [{
    type: 'Feature', properties,
    geometry: { type: 'Polygon', coordinates: [[[-half, -half], [half, -half], [half, half], [-half, half], [-half, -half]]] },
}] });

/** A gray ground with a tower in the middle, seen from above, and a drawer whose pointer events are made here. */
function drawing({ map, host, canvas }: Scene, options: RegionDrawerOptions = {}) {
    map.loadCollection('ground', { type: 'polygons', collection: square(20_000) });
    map.updateRenderInfo('ground', { color: { r: 120, g: 120, b: 120, alpha: 1 }, showBorders: false });
    map.loadCollection('tower', { type: 'buildings', collection: square(60, { height: 50 }) });
    map.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 1000]);
    map.camera.update();
    const drawer = new RegionDrawer(map, host, { color: () => '#ff0000', ...options });
    const surface = host.querySelector<HTMLElement>('.autk-draw-overlay')!;
    // Synthetic events do not register active pointer IDs with the browser.
    vi.spyOn(surface, 'setPointerCapture').mockImplementation(() => {});
    const { left, top } = canvas.getBoundingClientRect();
    const pointer = (type: string, [x, y]: XY) => surface.dispatchEvent(new PointerEvent(type, {
        pointerId: 3, pointerType: 'mouse', button: 0, bubbles: true, cancelable: true, clientX: left + x, clientY: top + y,
    }));
    const start = (tool: DrawTool, points: XY[], cursor: XY) => {
        drawer.setTool(tool);
        for (const point of points) {
            pointer('pointerdown', point);
            if (tool === 'polygon') pointer('pointerup', point);
        }
        pointer('pointermove', cursor);
    };
    const boundary = (points: XY[]) => drawer.setBoundary(points.map(([x, y]) => map.screenToLonLat(x, y)!), '#0000ff');
    return { drawer, surface, start, boundary };
}

const BLUE = [0, 0, 255, 255], RED = [255, 0, 0, 255], WHITE = [255, 255, 255, 255];
/** The color of the drawer's tint, red at 15%, over another. */
const tinted = ([r, g, b]: number[]) => [r * 0.85 + 255 * 0.15, g * 0.85, b * 0.85, 255];

test('the canvas holds the outline and the shape in progress, over the buildings', mapCase(async scene => {
    const { frame, rgba, near, identical } = scene;
    const { drawer, surface, start, boundary } = drawing(scene);
    const bare = await frame();
    // Its upper edge crosses the roof. From the first vertex on, dashes of 5 pixels alternate with gaps of 4.
    boundary([[20, 64], [108, 64], [108, 110], [20, 110]]);
    const kept = await frame();
    near(rgba(kept, 67, 64), BLUE, 'Dash over the roof');
    near(rgba(kept, 63, 64), rgba(bare, 63, 64), 'Gap over the roof');
    near(rgba(kept, 108, 110), WHITE, 'Marker of the outline');
    near(rgba(kept, 64, 80), rgba(bare, 64, 80), 'An outline is not filled');

    start('polygon', [[10, 10], [118, 10]], [64, 50]);
    const polygon = await frame();
    near(rgba(polygon, 10, 10), WHITE, 'Marker of a placed vertex');
    near(rgba(polygon, 64, 30), tinted(rgba(kept, 64, 30)), 'Inside of the polygon');
    near(rgba(polygon, 22, 10), RED, 'Dash of the polygon');
    near(rgba(polygon, 67, 64), BLUE, 'The outline stays while a new shape is drawn');
    drawer.cancel();
    identical(kept, await frame(), 'Canceling left something of the polygon');

    start('rectangle', [[40, 20]], [90, 50]);
    near(rgba(await frame(), 64, 35), tinted(rgba(kept, 64, 35)), 'Inside of the rectangle');
    start('arrow', [[20, 30]], [100, 30]);
    const arrow = await frame();
    near(rgba(arrow, 60, 30), RED, 'Shaft of the arrow');
    near(rgba(arrow, 60, 34), rgba(kept, 60, 34), 'Beside the shaft');
    near(rgba(arrow, 90, 34), RED, 'Head of the arrow');

    expect(surface.childElementCount).toBe(0);
    drawer.destroy();
    identical(bare, await frame(), 'The drawer left something behind');
}));

test('on terrain the canvas holds them over the whole map', mapCase(async scene => {
    const { map, frame, rgba, near, identical } = scene;
    const { drawer, start, boundary } = drawing(scene, { boundaryPlacement: 'ground' });
    map.loadTerrain({ source: { collection: { type: 'FeatureCollection', bbox: [-20_000, -20_000, 20_000, 20_000], features: [{
        type: 'Feature', geometry: null, properties: { rasterResX: 3, rasterResY: 3, height: Array(9).fill(100) },
    }] }, property: 'height' }, overlaySize: 128, validation: false });
    for (let i = 0; i < 4; i++) await frame();
    const bare = await frame();
    boundary([[20, 64], [108, 64], [108, 110], [20, 110]]);
    start('polygon', [[10, 10], [118, 10]], [64, 50]);
    const shown = await frame();
    near(rgba(shown, 67, 64), BLUE, 'Dash over the roof');
    near(rgba(shown, 108, 110), WHITE, 'Marker of the outline');
    near(rgba(shown, 64, 30), tinted(rgba(bare, 64, 30)), 'Inside of the polygon');
    drawer.destroy();
    identical(bare, await frame(), 'The drawer left something behind');
}));

test('a preview resolves inherited CSS colors with alpha', mapCase(async scene => {
    const { frame, host, rgba, near } = scene;
    host.style.setProperty('--draw-color', 'rgba(255, 0, 0, 0.5)');
    host.style.color = 'rgb(0, 0, 255)';
    let color = 'var(--draw-color)';
    const { start } = drawing(scene, { color: () => color });
    const bare = rgba(await frame(), 60, 30);
    start('arrow', [[20, 30]], [100, 30]);
    near(rgba(await frame(), 60, 30), [(bare[0] + 255) / 2, bare[1] / 2, bare[2] / 2, 255], 'inherited red');
    color = 'currentColor';
    near(rgba(await frame(), 60, 30), BLUE, 'current color');
}));

test('Enter on Cancel leaves the polygon draft for the focused button to discard', mapCase(async scene => {
    const { drawer, start } = drawing(scene);
    const button = scene.host.appendChild(document.createElement('button'));
    button.textContent = 'Cancel';
    button.onclick = () => drawer.cancel();
    const created = vi.fn();
    drawer.events.on('region', created);
    start('polygon', [[14, 14], [100, 20], [72, 95]], [72, 95]);
    button.focus();
    expect(button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))).toBe(true);
    button.click();
    expect(created).not.toHaveBeenCalled();
    expect(drawer.finishPolygon()).toBe(false);
    drawer.destroy();
}));
