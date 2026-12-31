import { crsToLonLat } from '@urban-toolkit/autk-core';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { expect, test, vi } from 'vitest';
import { MapEvent, type LensEventData, type MapBounds, type MapClickEventData } from '../../../../src';
import type { VectorLayer } from '../../../../src/layer-vector';
import { assert, mapCase, type Scene } from '../../../fixtures/map-scene';

type XY = [number, number];

const SIZE = 128;
/** 400 m across, about half the width of a view from 1 km above. */
const LENS: MapBounds = [-200, -200, 200, 200];
const RED = { r: 200, g: 0, b: 0, alpha: 1 }, BLUE = { r: 0, g: 0, b: 200, alpha: 1 };

const collection = (geometries: Geometry[]): FeatureCollection => ({
    type: 'FeatureCollection',
    features: geometries.map((geometry, i): Feature => ({ type: 'Feature', properties: { value: i % 5 }, geometry })),
});
const square = (half: number, x = 0, y = 0): Geometry => ({ type: 'Polygon', coordinates: [
    [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half], [x - half, y - half]],
] });
/** Places 90 m apart, all over the view and past it. */
const grid = Array.from({ length: 441 }, (_, i): XY => [(i % 21 - 10) * 90, (Math.floor(i / 21) - 10) * 90]);

function look({ map }: Scene, tilt = 0, turned = 0, elevation = 0) {
    const north = [-Math.sin(turned), Math.cos(turned)], back = -1000 * Math.sin(tilt);
    map.camera.resetCamera([...north, 0], [0, 0, elevation], [north[0] * back, north[1] * back, 1000 * Math.cos(tilt) + elevation]);
    map.camera.update();
}

/** A gray ground 40 km across, which also sets the map's origin at 0, 0. */
function ground(scene: Scene) {
    scene.map.loadCollection('ground', { type: 'polygons', collection: collection([square(20_000)]) });
    scene.map.updateRenderInfo('ground', { color: { r: 120, g: 120, b: 120, alpha: 1 }, showBorders: false });
    look(scene);
}

/** One layer named `data` of each kind that a lens can cut. */
const LAYERS: Record<string, (scene: Scene) => void> = {
    'areas and their borders': ({ map }) => {
        map.loadCollection('data', { type: 'polygons', collection: collection(grid.map(([x, y]) => square(35, x, y))), property: 'properties.value' });
        map.updateRenderInfo('data', { isColorMap: true, strokeColor: BLUE });
        expect(map.layerManager.searchByLayerId('data')!.layerRenderInfo.isColorMap).toBe(true);
    },
    'lines': ({ map }) => {
        map.loadCollection('data', { type: 'polylines', collection: collection(
            grid.map(([x, y]) => ({ type: 'LineString', coordinates: [[x - 60, y - 20], [x + 60, y + 25]] })),
        ) });
        map.updateRenderInfo('data', { color: RED, polylinesWidth: 20 });
    },
    'points': ({ map }) => {
        map.loadCollection('data', { type: 'points', collection: collection(grid.map(coordinates => ({ type: 'Point', coordinates }))) });
        map.updateRenderInfo('data', { color: RED, pointSize: 25 });
    },
    'a raster': ({ map }) => {
        const cells = 40;
        map.loadCollection('data', { type: 'raster', property: 'band', collection: {
            type: 'FeatureCollection', bbox: [-1000, -1000, 1000, 1000], features: [{ type: 'Feature', geometry: null, properties: {
                rasterResX: cells, rasterResY: cells, band: Array.from({ length: cells * cells }, (_, i) => i % 7),
            } }],
        } });
    },
};

/** Asserts that a frame is `inside` where the lens is and `outside` elsewhere, but along the outline that hides the cut. */
function isCut(scene: Scene, frame: Uint8Array, inside: Uint8Array, outside: Uint8Array, bounds: MapBounds) {
    const { map, rgba, near } = scene;
    const [minX, minY, maxX, maxY] = bounds;
    const holds = (x: number, y: number) => {
        const at = map.groundAt((x + 0.5) / SIZE, 1 - (y + 0.5) / SIZE);
        return !!at && at[0] > minX && at[0] < maxX && at[1] > minY && at[1] < maxY;
    };
    // The markers of the corners reach further than the sides do.
    const corners = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]
        .map(([x, y]) => map.lonLatToScreen(...crsToLonLat(map.workspaceCrs, x, y))!);
    const compared = { inside: 0, outside: 0 }, telling = { inside: 0, outside: 0 };
    for (let y = 8; y < SIZE - 8; y++) for (let x = 8; x < SIZE - 8; x++) {
        const here = holds(x, y);
        if (corners.some(corner => Math.hypot(corner[0] - x - 0.5, corner[1] - y - 0.5) < 8)) continue;
        if ([[7, 0], [-7, 0], [0, 7], [0, -7], [5, 5], [5, -5], [-5, 5], [-5, -5]].some(([dx, dy]) => holds(x + dx, y + dy) !== here)) continue;
        const side = here ? 'inside' : 'outside';
        near(rgba(frame, x, y), rgba(here ? inside : outside, x, y), `Pixel ${x}, ${y}, ${side} the lens`);
        compared[side]++;
        if (rgba(inside, x, y).some((value, i) => Math.abs(value - rgba(outside, x, y)[i]) > 20)) telling[side]++;
    }
    // The two frames differ on both sides, or a lens that cuts nothing would pass.
    for (const side of ['inside', 'outside'] as const) {
        assert(telling[side] > 200, `Only ${telling[side]} of ${compared[side]} pixels ${side} the lens could tell`);
    }
}

for (const [name, load] of Object.entries(LAYERS)) {
    test(`the lens cuts ${name} on the ground, however the map is seen`, mapCase(async scene => {
        const { map, frame, identical } = scene;
        ground(scene);
        load(scene);
        for (const [tilt, turned] of [[0, 0], [0, 0.6], [0.8, 0.3]]) {
            look(scene, tilt, turned);
            map.updateRenderInfo('data', { isLens: false, isSkip: false });
            const everywhere = await frame();
            map.updateRenderInfo('data', { isSkip: true });
            const without = await frame();
            map.updateRenderInfo('data', { isLens: true, isSkip: false });
            identical(without, await frame(), 'A layer of the lens showed on a map without one');
            map.setLens(LENS);
            isCut(scene, await frame(), everywhere, without, LENS);
            map.setLens(null);
            identical(without, await frame(), 'The lens left something behind');
        }
    }));
}

test('the lens cuts what lies on terrain', mapCase(async scene => {
    const { map, frame, identical } = scene;
    ground(scene);
    LAYERS['a raster'](scene);
    map.loadTerrain({ source: { collection: { type: 'FeatureCollection', bbox: [-20_000, -20_000, 20_000, 20_000], features: [{
        type: 'Feature', geometry: null, properties: { rasterResX: 3, rasterResY: 3, height: Array(9).fill(400) },
    }] }, property: 'height' }, overlaySize: 512, validation: false });
    look(scene, 0.5, 0, 400);
    const settled = async () => {
        // The first frames find the ground in view, which the next one covers.
        for (let i = 0; i < 4; i++) await frame();
        return frame();
    };
    const everywhere = await settled();
    map.updateRenderInfo('data', { isLens: true });
    const without = await settled();
    map.setLens(LENS);
    isCut(scene, await settled(), everywhere, without, LENS);
    map.setLens(null);
    identical(without, await settled(), 'The lens left something behind');
}));

test('the lens cuts map tiles, images and numbers alike', mapCase(async scene => {
    const { map, frame } = scene;
    const image = new OffscreenCanvas(64, 64);
    const context = image.getContext('2d')!;
    for (let i = 0; i < 8; i++) {
        context.fillStyle = `hsl(${i * 45} 80% 50%)`;
        context.fillRect(0, i * 8, 64, 8);
    }
    const png = await image.convertToBlob({ type: 'image/png' });
    const nativeFetch = window.fetch;
    window.fetch = ((input: RequestInfo | URL, options?: RequestInit) => String(input).startsWith('https://autark-lens.test/')
        ? Promise.resolve(new Response(png)) : nativeFetch(input, options)) as typeof fetch;
    try {
        map.setView({ center: { longitude: 0, latitude: 0 }, zoom: 2.4 });
        map.camera.update();
        map.loadTiles('image', { source: { urlTemplate: 'https://autark-lens.test/{z}/{x}/{y}.png', attribution: 'Synthetic tiles', maxZoom: 3 } });
        map.loadTiles('numbers', {
            // Eight columns to a tile.
            source: { attribution: 'Synthetic tiles', bandCount: 1, tileSize: 256, minZoom: 0, maxZoom: 3, loadBands: async () => ({
                width: 256, height: 256, bands: [Float32Array.from({ length: 256 * 256 }, (_, i) => Math.floor(i % 256 / 32))],
            }) },
            colorStyle: { band: 0, stops: [{ value: 0, color: RED }, { value: 7, color: BLUE }] },
        });
        /** Draws until every layer that shows has all its tiles, at the detail of the view. */
        const load = async () => {
            const stats = () => ['image', 'numbers'].map(id => map.getTileStats(id)!).filter(({ visible }) => visible);
            for (let tries = 0; stats().some(({ readyTiles, missingTiles, fallbackTiles }) => !readyTiles || missingTiles + fallbackTiles > 0); tries++) {
                assert(tries < 500, `Tiles did not load: ${JSON.stringify(stats())}`);
                await frame();
                await new Promise(resolve => setTimeout(resolve, 10));
            }
        };
        await load();
        const numbers = await frame();
        map.updateRenderInfo('numbers', { isSkip: true });
        const images = await frame();
        map.updateRenderInfo('image', { isSkip: true });
        const nothing = await frame();
        const [halfX, halfY] = map.groundAt(0.75, 0.75)!;
        const bounds: MapBounds = [-halfX, -halfY, halfX, halfY];
        map.setLens(bounds);
        map.updateRenderInfo('numbers', { isSkip: false, isLens: true });
        map.updateRenderInfo('image', { isSkip: false });
        await load();
        isCut(scene, await frame(), numbers, images, bounds);
        map.updateRenderInfo('numbers', { isSkip: true });
        map.updateRenderInfo('image', { isLens: true });
        await load();
        isCut(scene, await frame(), images, nothing, bounds);
    } finally {
        window.fetch = nativeFetch;
    }
}, { crs: 'EPSG:3857' }));

test('dragging the lens moves what it shows and uploads its rectangle alone', mapCase(async scene => {
    const { map, canvas, frame, stateUploads } = scene;
    ground(scene);
    LAYERS['a raster'](scene);
    const everywhere = await frame();
    map.updateRenderInfo('data', { isLens: true });
    const without = await frame();
    map.setLens(LENS);
    await frame();

    const events: LensEventData[] = [];
    map.events.on(MapEvent.LENS, event => events.push(event));
    // Synthetic events do not register active pointer IDs with the browser.
    vi.spyOn(canvas, 'setPointerCapture').mockImplementation(() => {});
    const { left, top } = canvas.getBoundingClientRect();
    const pointer = (type: string, x: number, y: number) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId: 3, pointerType: 'mouse', button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true,
        clientX: left + x, clientY: top + y,
    }));
    try {
        const before = map.camera.getEye();
        pointer('pointerdown', 64, 64);
        pointer('pointermove', 74, 58);
        const moved = await stateUploads(frame, ['Lens buffer', 'Drawn shapes']);
        pointer('pointermove', 84, 52);
        pointer('pointerup', 84, 52);
        expect(map.camera.getEye()).toEqual(before);
        expect(events.map(({ phase }) => phase)).toEqual(['start', 'move', 'move', 'end']);
        isCut(scene, moved, everywhere, without, events[1].bounds!);
        isCut(scene, await frame(), everywhere, without, map.lens!);
        expect(map.lens![0]).toBeGreaterThan(LENS[0] + 100);

        // Escape gives up the next drag, and the rest of that press does nothing.
        const kept = map.lens;
        pointer('pointerdown', 84, 52);
        pointer('pointermove', 60, 60);
        expect(map.lens).not.toEqual(kept);
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        pointer('pointermove', 50, 60);
        pointer('pointerup', 50, 60);
        expect(map.lens).toEqual(kept);
        expect(map.camera.getEye()).toEqual(before);
    } finally {
        vi.restoreAllMocks();
    }
}));

test('the outline of the lens is solid, with its corners marked, over buildings too', mapCase(async scene => {
    const { map, frame, rgba, near, identical } = scene;
    ground(scene);
    map.loadCollection('tower', { type: 'buildings', collection: { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { height: 30 }, geometry: square(40, 0, 200) },
    ] } });
    const bare = await frame();
    map.setLens(LENS);
    const shown = await frame();
    const at = ([x, y]: XY): XY => {
        // A place on the ground of a view from straight above, as a pixel.
        const [right, top] = map.groundAt(1, 1)!;
        return [Math.floor((x / right + 1) / 2 * SIZE), Math.floor((1 - y / top) / 2 * SIZE)];
    };
    const [left, bottom] = at([-200, -200]), [right, top] = at([200, 200]);
    // Every step along the upper side is dark, across the tower as well: a dashed line would let some of it through.
    for (let x = left + 8; x < right - 8; x++) {
        const darkest = Math.min(...[-1, 0, 1].map(dy => rgba(shown, x, top + dy)[0]));
        assert(darkest < 110, `The upper side is ${darkest} at ${x}`);
    }
    for (const [x, y] of [[left, bottom], [right, bottom], [right, top], [left, top]]) {
        near(rgba(shown, x, y), [255, 255, 255, 255], `Marker at ${x}, ${y}`);
    }
    near(rgba(shown, 64, 90), rgba(bare, 64, 90), 'A lens without layers changed what it shows');
    map.setLens(null);
    identical(bare, await frame(), 'The lens left something behind');

    // What stands up cannot be cut on the ground.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        map.updateRenderInfo('tower', { isLens: true });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('buildings cannot be drawn in a lens'));
    } finally {
        warn.mockRestore();
    }
    identical(bare, await frame(), 'The tower left the map');
}));

test('a layer of the lens is picked inside it alone', mapCase(async scene => {
    const { map, layer, flat } = scene;
    ground(scene);
    map.loadCollection('data', { type: 'polygons', collection: collection([square(1000)]) });
    map.updateRenderInfo('data', { isLens: true, isClick: true });
    const pickAt = (x: number, y: number) => new Promise<MapClickEventData>(resolve => {
        const picked = (event: MapClickEventData) => {
            map.events.off(MapEvent.CLICK, picked);
            resolve(event);
        };
        map.events.on(MapEvent.CLICK, picked);
        (layer('data') as VectorLayer).layerRenderInfo.pickedComps = [x, y];
        flat.renderFrame(true);
    });
    const [id] = map.getFeatureIds('data');
    expect(await pickAt(64, 64)).toMatchObject({ hit: null, selection: [] });
    map.setLens(LENS);
    expect(await pickAt(64, 64)).toMatchObject({ hit: id, selection: [id] });
    // A click beside the lens hits nothing, which clears the selection as it does beside any layer.
    expect(await pickAt(10, 64)).toMatchObject({ hit: null, selection: [] });
}));

test('a named mask updates circles, holes and disjoint polygons without rebuilding the layer', mapCase(async scene => {
    const { map, frame, rgba, near } = scene;
    ground(scene);
    map.loadCollection('fill', { type:'polygons', collection:collection([square(1000)]) });
    map.updateRenderInfo('fill',{ color:RED, showBorders:false });
    const filled = await frame();
    map.updateRenderInfo('fill',{ lensId:'area' });
    const bare = await frame();
    expect(rgba(filled,64,64)).not.toEqual(rgba(bare,64,64));
    const set = (shape: import('../../../../src').LensShape) => map.lenses.set('area',{ shape });
    set({type:'circle',center:[0,0],radius:180});
    const round = await frame();
    near(rgba(round,64,64),rgba(filled,64,64),'circle center');
    near(rgba(round,10,10),rgba(bare,10,10),'outside circle');
    const loop = (r:number,x=0) => [[x-r,-r],[x+r,-r],[x+r,r],[x-r,r],[x-r,-r]];
    set({type:'polygon',geometry:{type:'Polygon',coordinates:[loop(310),loop(80)]}});
    const hole = await frame();
    near(rgba(hole,64,64),rgba(bare,64,64),'inside hole');
    near(rgba(hole,88,64),rgba(filled,88,64),'outside hole');
    set({type:'polygon',geometry:{type:'MultiPolygon',coordinates:[[loop(100,-210)],[loop(100,210)]]}});
    const split = await frame();
    near(rgba(split,64,64),rgba(bare,64,64),'between two parts');
    near(rgba(split,88,64),rgba(filled,88,64),'inside second part');
    map.controls.lenses.setVisible('area', false);
    scene.identical(bare,await frame(),'hidden lens');
    map.lenses.remove('area');
    scene.identical(bare,await frame(),'removed lens');
}));

test('a vertical cut affects depth and picking while whole-building mode keeps a large ID intact', mapCase(async scene => {
    const { map,frame,rgba,near,layer,flat } = scene;
    ground(scene);
    const id = 2 ** 40 + 1;
    const data = collection([square(260)]);
    Object.assign(data.features[0], { autkId:id,properties:{height:30} });
    map.loadCollection('tower',{type:'buildings',collection:data});
    map.updateRenderInfo('tower',{isClick:true});
    const full = await frame();
    map.lenses.set('side',{shape:{type:'rectangle',bounds:[-350,-350,-60,350]}});
    map.updateRenderInfo('tower',{lensId:'side',lensMode:'clip'});
    const cut = await frame();
    expect(rgba(cut,64,64)).not.toEqual(rgba(full,64,64));
    near(rgba(cut,42,64),rgba(full,42,64),'kept roof');
    const hit = () => new Promise<MapClickEventData>(resolve => {
        const read = (event:MapClickEventData) => { map.events.off(MapEvent.CLICK,read); resolve(event); };
        map.events.on(MapEvent.CLICK,read);
        layer('tower').layerRenderInfo.pickedComps = [64,64];
        flat.renderFrame(true);
    });
    expect((await hit()).hit).toBeNull();
    map.updateRenderInfo('tower',{lensMode:'feature'});
    near(rgba(await frame(),64,64),rgba(full,64,64),'intersecting building');
    expect((await hit()).hit).toBe(id);
    for (const lensCriterion of ['centroid','contains'] as const) {
        map.updateRenderInfo('tower',{lensCriterion});
        expect((await hit()).hit).toBeNull();
    }
    map.updateRenderInfo('tower',{lensId:null});
    expect((await hit()).hit).toBe(id);
}));
