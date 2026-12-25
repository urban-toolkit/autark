import { crsToLonLat } from '@urban-toolkit/autk-core';
import type { Feature, FeatureCollection } from 'geojson';
import { expect, test } from 'vitest';
import { mapCase, type Scene } from '../../../fixtures/map-scene';

const collection = (features: Feature[]): FeatureCollection => ({ type: 'FeatureCollection', features });
const square = (half: number): Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [
    [[-half, -half], [half, -half], [half, half], [-half, half], [-half, -half]],
] } });
const line = (y: number, run: number, rise: number): Feature => ({ type: 'Feature', properties: {}, geometry: {
    type: 'LineString', coordinates: [[-run, y - rise], [run, y + rise]],
} });
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

/** A gray ground, a parcel 400 m wide with a thin black border, and one black line. */
function parcelAndLine({ map }: Scene, feature: Feature, width: number) {
    const BLACK = { r: 0, g: 0, b: 0, alpha: 1 };
    map.loadCollection('ground', { type: 'polygons', collection: collection([square(20_000)]) });
    map.updateRenderInfo('ground', { color: { r: 120, g: 120, b: 120, alpha: 1 }, showBorders: false });
    map.loadCollection('parcel', { type: 'polygons', collection: collection([square(200)]) });
    map.updateRenderInfo('parcel', { showFill: false, strokeColor: BLACK });
    map.loadCollection('line', { type: 'polylines', collection: collection([feature]) });
    map.updateRenderInfo('line', { color: BLACK, polylinesWidth: width });
}

/** Terrain 1,600 m above the sea with a mountain far outside the view, and eight overlay pixels for each of the canvas. */
function raise({ map }: Scene) {
    map.loadTerrain({ source: { collection: { type: 'FeatureCollection', bbox: [-20_000, -20_000, 20_000, 20_000], features: [{
        type: 'Feature', geometry: null, properties: { rasterResX: 3, rasterResY: 3, height: [...Array(8).fill(1600), 3000] },
    }] }, property: 'height' }, overlaySize: 1024, validation: false });
}

function look({ map }: Scene, tilt: number, elevation: number) {
    map.camera.resetCamera([0, Math.cos(tilt), Math.sin(tilt)], [0, 0, elevation],
        [0, -1000 * Math.sin(tilt), 1000 * Math.cos(tilt) + elevation]);
    map.camera.update();
}

async function settled({ frame }: Scene) {
    // The first frames find the ground in view, which the next one covers.
    for (let i = 0; i < 3; i++) await frame();
    return frame();
}

/** How much of a pixel's width is black, summed over the pixels across a line. */
function inkOf({ rgba }: Scene, data: Uint8Array, across: [number, number][], [groundX, groundY]: [number, number]) {
    const ground = rgba(data, groundX, groundY)[0];
    return across.reduce((sum, [x, y]) => sum + 1 - rgba(data, x, y)[0] / ground, 0);
}

test('borders and lines thinner than a pixel stay whole on a small terrain map, as on a flat one', mapCase(async scene => {
    // The line is 0.6 pixels wide.
    parcelAndLine(scene, line(300, 400, 40), 4);
    const measure = (data: Uint8Array) => ({
        border: range(48, 80).map(y => inkOf(scene, data, range(28, 39).map(x => [x, y]), [45, y])),
        line: range(10, 118).map(x => inkOf(scene, data, range(5, 30).map(y => [x, y]), [64, 40])),
    });
    look(scene, 0, 0);
    const flat = measure(await scene.frame());
    raise(scene);
    look(scene, 0, 1600);
    const terrain = measure(await settled(scene));
    for (const [name, { border, line }] of Object.entries({ flat, terrain })) {
        expect(Math.min(...border), `Border, ${name}`).toBeGreaterThan(0.9);
        expect(Math.max(...border), `Border, ${name}`).toBeLessThan(1.1);
        expect(Math.min(...line), `Line, ${name}`).toBeGreaterThan(0.35);
        expect(Math.max(...line), `Line, ${name}`).toBeLessThan(0.9);
    }
}));

test('in a tilted view a far line fades on terrain and does not break up', mapCase(async scene => {
    const { map } = scene;
    parcelAndLine(scene, line(3000, 6000, 60), 40);
    raise(scene);
    look(scene, 1.1, 1600);
    const data = await settled(scene);
    const rowOf = (y: number) => Math.floor(map.lonLatToScreen(...crsToLonLat('EPSG:3395', 0, y))![1]);
    for (const [name, y, columns] of [['line', 3000, range(10, 118)], ['far border of the parcel', 200, range(45, 83)]] as const) {
        const row = rowOf(y);
        const ink = columns.map(x => inkOf(scene, data, range(row - 2, row + 4).map(at => [x, at]), [x, row + 8]));
        expect(Math.min(...ink), `The ${name}`).toBeGreaterThan(0.08);
    }
}));
