import { crsToLonLat } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { expect, test, vi } from 'vitest';
import { mapCase, type Scene } from '../../../fixtures/map-scene';

const square = (x: number, half: number) => [[x - half, -half], [x + half, -half], [x + half, half], [x - half, half], [x - half, -half]];
const area = (half: number, properties = {}): FeatureCollection => ({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [square(0, half)] } },
] });
const lonLat = ([x, y]: number[]) => crsToLonLat('EPSG:3395', x, y);

/** Lays a gray ground, and returns what adds a black arrow to it, from 300 m west to 300 m east of the view's center. */
function trips({ map }: Scene) {
    map.loadCollection('ground', { type: 'polygons', collection: area(20_000) });
    map.updateRenderInfo('ground', { color: { r: 120, g: 120, b: 120, alpha: 1 }, showBorders: false });
    return () => map.createNamedSelection('Trips', '#000000').addFlow({
        from: { kind: 'region', ring: square(-300, 20).map(lonLat) }, to: { kind: 'region', ring: square(300, 20).map(lonLat) },
        a: lonLat([-300, 0]), b: lonLat([300, 0]),
    });
}

function lookDown({ map }: Scene, distance: number, elevation = 0) {
    map.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, elevation + distance]);
    map.camera.update();
}

/** The width of the arrow's shaft and the height of its head, in pixels of the canvas. */
function measure({ rgba }: Scene, data: Uint8Array) {
    const ground = rgba(data, 64, 20)[0];
    const ink = (x: number, y: number) => 1 - rgba(data, x, y)[0] / ground;
    const pixels = Array.from({ length: 128 }, (_, i) => i);
    const rows = pixels.slice(40, 88);
    return {
        shaft: rows.reduce((sum, y) => sum + ink(60, y), 0) / 0.92,
        head: rows.filter(y => pixels.slice(70).some(x => ink(x, y) > 0.4)).length,
    };
}

function expectSize({ shaft, head }: ReturnType<typeof measure>, view: string) {
    expect(shaft, `Shaft ${view}`).toBeGreaterThan(2.1);
    expect(shaft, `Shaft ${view}`).toBeLessThan(2.9);
    expect(head, `Head ${view}`).toBeGreaterThanOrEqual(12);
    expect(head, `Head ${view}`).toBeLessThanOrEqual(16);
}

test('the canvas holds a flow arrow of the same size at every zoom', mapCase(async scene => {
    const { host, frame } = scene;
    trips(scene)();
    for (const distance of [1000, 1500, 2000]) {
        lookDown(scene, distance);
        expectSize(measure(scene, await frame()), `from ${distance} m`);
    }
    scene.map.camera.setOrthographicBounds(-500, 500, -500, 500);
    expectSize(measure(scene, await frame()), 'with fixed orthographic bounds');
    expect(host.querySelector('svg')).toBeNull();
}));

test('a flow arrow keeps that size on terrain far above the sea', mapCase(async scene => {
    const { map, frame } = scene;
    const add = trips(scene);
    map.loadTerrain({ source: { collection: { type: 'FeatureCollection', bbox: [-20_000, -20_000, 20_000, 20_000], features: [{
        type: 'Feature', geometry: null, properties: { rasterResX: 3, rasterResY: 3, height: Array(9).fill(1600) },
    }] }, property: 'height' }, overlaySize: 1024, validation: false });
    add();
    for (const distance of [1000, 2000]) {
        lookDown(scene, distance, 1600);
        // The first frames find the ground in view, which the next one covers.
        for (let i = 0; i < 3; i++) await frame();
        expectSize(measure(scene, await frame()), `from ${distance} m`);
    }
}));

test('a flow arrow passes behind a building', mapCase(async scene => {
    const { map, frame, rgba, near } = scene;
    const add = trips(scene);
    map.loadCollection('tower', { type: 'buildings', collection: area(60, { height: 50 }) });
    lookDown(scene, 1000);
    const bare = await frame();
    add();
    const shown = await frame();
    expect(rgba(shown, 40, 64)[0]).toBeLessThan(rgba(bare, 40, 64)[0] / 2);
    near(rgba(shown, 64, 64), rgba(bare, 64, 64), 'Arrow over the roof');

    const selection = map.namedSelections[0];
    map.setSelectionTool('delete');
    const { left, top } = map.canvas.getBoundingClientRect();
    const click = (x: number) => map.handleSelectionPointerDown(new PointerEvent('pointerdown', {
        button: 0, clientX: left + x, clientY: top + 64,
    }));
    expect(click(64)).toBe(false);
    expect(selection.flows).toHaveLength(1);
    expect(click(40)).toBe(true);
    expect(selection.flows).toHaveLength(0);

    map.setSkipped('tower', map.getFeatureIds('tower'));
    add();
    map.setSelectionTool('delete');
    await frame();
    expect(click(64)).toBe(true);
}));

test('committed arrows inherit CSS colors and transparency', mapCase(async scene => {
    const { map, host, rgba, frame, near } = scene;
    host.style.color = 'rgba(255, 0, 0, 0.5)';
    host.style.setProperty('--flow-color', 'currentColor');
    const add = trips(scene);
    lookDown(scene, 1000);
    const ground = rgba(await frame(), 60, 64);
    add();
    const selection = map.namedSelections[0];
    for (const color of ['currentColor', 'var(--flow-color)']) {
        selection.color = color;
        near(rgba(await frame(), 60, 64), [ground[0] * 0.54 + 255 * 0.46, ground[1] * 0.54, ground[2] * 0.54, 255], color);
    }
    selection.color = 'transparent';
    near(rgba(await frame(), 60, 64), ground, 'transparent arrow');
}));

test('touch deletion requires a confirmed tap on the same region or arrow', mapCase(async scene => {
    const { map, canvas, frame } = scene;
    const add = trips(scene);
    lookDown(scene, 1000);
    add();
    await frame();
    const flow = map.namedSelections[0];
    const region = map.createNamedSelection('Area');
    region.addPlace({ kind: 'region', ring: [[30, 12], [85, 12], [85, 32], [30, 32], [30, 12]]
        .map(([x, y]) => map.screenToLonLat(x, y)!) });
    map.setSelectionTool('delete');
    vi.spyOn(canvas, 'setPointerCapture').mockImplementation(() => {});
    const { left, top } = canvas.getBoundingClientRect();
    const touch = (type: string, x: number, y: number, id = 1) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: 'touch', isPrimary: id === 1, button: 0, buttons: 1,
        bubbles: true, cancelable: true, clientX: left + x, clientY: top + y,
    }));
    touch('pointerdown', 20, 20);
    expect(region.places).toHaveLength(1);
    touch('pointercancel', 20, 20);
    touch('pointerdown', 20, 20);
    touch('pointermove', 35, 20);
    touch('pointermove', 20, 20);
    touch('pointerup', 20, 20);
    expect(region.places).toHaveLength(1);
    touch('pointerdown', 64, 64);
    touch('pointerdown', 50, 20, 2);
    touch('pointerup', 50, 20, 2);
    touch('pointerup', 64, 64);
    expect(flow.flows).toHaveLength(1);
    expect(region.places).toHaveLength(1);
    touch('pointerdown', 64, 64);
    map.setSelectionTool('none');
    touch('pointerup', 64, 64);
    expect(flow.flows).toHaveLength(1);
    map.setSelectionTool('delete');
    touch('pointerdown', 64, 64);
    expect(flow.flows).toHaveLength(1);
    touch('pointerup', 64, 64);
    expect(flow.flows).toHaveLength(0);
    touch('pointerdown', 20, 20);
    touch('pointerup', 20, 20);
    expect(region.places).toHaveLength(0);
}));
