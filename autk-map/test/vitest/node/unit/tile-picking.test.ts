import type { FeatureCollection } from 'geojson';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WORKSPACE_CRS, lonLatToCrs } from '@urban-toolkit/autk-core';
import { AutkMap } from '../../../../src/map';
import type { LoadTilesParams, MapOptions } from '../../../../src/api';
import type { TileLayer } from '../../../../src/layer-tiles';
import type { VectorLayer } from '../../../../src/layer-vector';
import { tileLonLatBounds } from '../../../../src/tile-index';
import type { TileIndex } from '../../../../src/tile-index';
import { MapEvent } from '../../../../src/types-events';
import type { MapClickEventData, MapEventData } from '../../../../src/types-events';

vi.mock('../../../../src/map-terrain', () => ({
    TerrainMapRenderPath: class {
        readonly renderFrame = vi.fn();
        readonly resetCamera = vi.fn();
        readonly destroy = vi.fn();
    },
}));

const WIDTH = 800;
const HEIGHT = 600;
const PICK_ZOOM = 19;
const CENTER = { latitude: 41.8722, longitude: -87.6489 };

// ── A page without a browser ─────────────────────────────────────────────────

/** A GPU that accepts every call and draws nothing, so the map runs its own frames. */
const gpu: object = new Proxy(() => undefined, {
    get: (_target, key) => {
        if (key === 'limits') return { maxTextureDimension2D: 8192, maxTextureArrayLayers: 256 };
        if (key === 'lost') return new Promise(() => undefined);
        if (key === Symbol.toPrimitive) return () => 1;
        return key === 'then' ? undefined : gpu;
    },
    apply: () => gpu,
});

type Listener = (event: object) => void;

class FakeTarget {
    private readonly listeners = new Map<string, Listener[]>();

    addEventListener(type: string, listener: Listener): void {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }

    removeEventListener(type: string, listener: Listener): void {
        this.listeners.set(type, (this.listeners.get(type) ?? []).filter(each => each !== listener));
    }

    fire(type: string, init: object = {}): void {
        const event = { type, target: this, preventDefault: () => undefined, stopPropagation: () => undefined, ...init };
        for (const listener of this.listeners.get(type) ?? []) listener(event);
    }
}

class FakeCanvas extends FakeTarget {
    width = WIDTH;
    height = HEIGHT;
    readonly offsetWidth = WIDTH;
    readonly offsetHeight = HEIGHT;
    readonly clientWidth = WIDTH;
    readonly clientHeight = HEIGHT;
    tabIndex = -1;
    readonly style = { getPropertyValue: () => '', setProperty: () => undefined };
    getContext = (): object => gpu;
    getBoundingClientRect = (): object => ({ left: 0, top: 0, width: WIDTH, height: HEIGHT });
    focus = (): void => undefined;
}

let page: FakeTarget;
let frames: Map<number, FrameRequestCallback>;
/** Addresses the map asked the tile server for, and the answers it still waits for while `holdImages` is on. */
let requested: TileIndex[];
let held: Array<() => void>;
let holdImages: boolean;

beforeEach(() => {
    page = new FakeTarget();
    frames = new Map();
    requested = [];
    held = [];
    holdImages = false;
    const flags = new Proxy({}, { get: () => 1 });
    for (const name of ['GPUBufferUsage', 'GPUTextureUsage', 'GPUShaderStage', 'GPUMapMode']) vi.stubGlobal(name, flags);
    vi.stubGlobal('navigator', { gpu });
    vi.stubGlobal('window', Object.assign(new FakeTarget(), { devicePixelRatio: 1 }));
    vi.stubGlobal('document', page);
    let nextFrame = 1;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
        frames.set(nextFrame, callback);
        return nextFrame++;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
    vi.stubGlobal('fetch', (url: string, { signal }: { signal: AbortSignal }) => new Promise((resolve, reject) => {
        const [z, x, y] = url.split('/').slice(-3).map(Number) as [number, number, number];
        requested.push({ z, x, y });
        signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')));
        const answer = () => resolve({ ok: true, status: 200, blob: async () => ({}) });
        if (holdImages) held.push(answer);
        else answer();
    }));
    vi.stubGlobal('createImageBitmap', async () => ({ width: 256, height: 256, close: () => undefined }));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** Runs frames until the map has nothing left to draw, with time in between for images and picks to arrive. */
async function drawFrames(): Promise<void> {
    for (let count = 0; count < 100; count++) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (frames.size === 0) return;
        const due = [...frames.values()];
        frames.clear();
        for (const callback of due) callback(count * 20);
    }
    throw new Error('The map keeps asking for frames.');
}

// ── A map over a tile server that has every tile up to zoom 20 ───────────────

interface View { zoom: number; yaw?: number; pitch?: number; devicePixelRatio?: number }

async function openMap(
    { zoom, yaw = 0, pitch = 0, devicePixelRatio = 1 }: View, options: Partial<LoadTilesParams> = {}, pickOn?: MapOptions['pickOn'],
) {
    Object.assign(window, { devicePixelRatio });
    const canvas = new FakeCanvas();
    const map = new AutkMap(canvas as unknown as HTMLCanvasElement, { showUi: false, pickOn });
    await map.init();
    map.setView({ center: CENTER, zoom });
    map.camera.yaw(yaw);
    map.camera.pitch(pitch);
    map.loadTiles('photo', {
        source: { urlTemplate: 'https://tiles.example/{z}/{x}/{y}', attribution: '© Example', maxZoom: 20 }, pickZoom: PICK_ZOOM, ...options,
    });
    map.updateRenderInfo('photo', { isClick: true });
    const clicks: Array<Omit<MapClickEventData, 'selection'> & { selection: TileIndex[] }> = [];
    const hovers: Array<Omit<MapEventData, 'selection'> & { selection: TileIndex[] | number[] }> = [];
    map.events.on(MapEvent.CLICK, event => {
        if (event.kind !== 'tile') throw new Error('Expected tile click');
        clicks.push({ ...event, selection: [...event.selection.tiles()] });
    });
    map.events.on(MapEvent.HOVER, event => hovers.push({
        ...event, selection: event.kind === 'tile' ? [...event.selection.tiles()] : event.selection,
    }));
    map.draw();
    await drawFrames();
    return {
        map, clicks, hovers,
        photo: map.layerManager.searchByLayerId('photo') as TileLayer,
        /** Double-clicks at a point of the canvas, and gives the selection that the map sends. */
        async doubleClick([x, y]: readonly [number, number]): Promise<TileIndex[]> {
            const before = clicks.length;
            canvas.fire('dblclick', { clientX: x, clientY: y });
            await drawFrames();
            expect(clicks).toHaveLength(before + 1);
            expect(clicks[before]!.layerId).toBe('photo');
            return clicks[before]!.selection;
        },
        /** Clicks once at a point of the canvas, without the double-click that a second one would make. */
        async click([x, y]: readonly [number, number]): Promise<void> {
            const at = { target: canvas, pointerType: 'mouse', pointerId: 1, button: 0, clientX: x, clientY: y };
            page.fire('pointerdown', { ...at, buttons: 1 });
            page.fire('pointerup', { ...at, buttons: 0 });
            await drawFrames();
        },
        /** Moves the pointer to a point of the canvas, and waits until the map has looked under it. */
        async moveTo([x, y]: readonly [number, number]): Promise<void> {
            page.fire('pointermove', { target: canvas, pointerType: 'mouse', pointerId: 1, buttons: 0, clientX: x, clientY: y });
            await new Promise(resolve => setTimeout(resolve, 40));
            await drawFrames();
        },
        async leave(): Promise<void> {
            canvas.fire('pointerleave');
            await drawFrames();
        },
    };
}
type OpenMap = Awaited<ReturnType<typeof openMap>>;

const pair = [5, 6].map(x => ({ z: PICK_ZOOM, x, y: 0 }));

/** Independent row-by-row expansion of a block. */
function tilesInside(tile: TileIndex, pickZoom = PICK_ZOOM): TileIndex[] {
    const side = 2 ** (pickZoom - tile.z);
    return Array.from({ length: side * side }, (_, i) => ({
        z: pickZoom, x: tile.x * side + i % side, y: tile.y * side + Math.floor(i / side),
    }));
}

/** The tile of `pickZoom` in the middle of the view. */
const CENTER_TILE: TileIndex = {
    z: PICK_ZOOM,
    x: Math.floor((CENTER.longitude + 180) / 360 * 2 ** PICK_ZOOM),
    y: Math.floor((0.5 - Math.asinh(Math.tan(CENTER.latitude * Math.PI / 180)) / (2 * Math.PI)) * 2 ** PICK_ZOOM),
};

const contains = (tile: TileIndex, inner: TileIndex): boolean =>
    inner.z >= tile.z && inner.x >> (inner.z - tile.z) === tile.x && inner.y >> (inner.z - tile.z) === tile.y;

/** The tile that is drawn where a finer one lies: the map asks the server for the tiles it draws and for coarser ones. */
function drawnAround(inner: TileIndex): TileIndex {
    return requested.filter(tile => contains(tile, inner)).reduce((finest, tile) => (tile.z > finest.z ? tile : finest));
}

/** Where the center of a tile is on the canvas, from the camera's matrix, or `null` when it is out of sight. */
function centerOnCanvas(map: AutkMap, tile: TileIndex): readonly [number, number] | null {
    const { west, south, east, north } = tileLonLatBounds(tile);
    const [x, y] = lonLatToCrs(DEFAULT_WORKSPACE_CRS, (west + east) / 2, (south + north) / 2);
    const point = [x! - map.layerManager.origin[0]!, y! - map.layerManager.origin[1]!, 0, 1];
    const matrix = map.camera.getViewProjectionMatrix();
    const [clipX, clipY, w] = [0, 1, 3].map(row => point.reduce((sum, value, column) => sum + matrix[column * 4 + row]! * value, 0)) as [number, number, number];
    const at = [(1 + clipX / w) / 2 * WIDTH, (1 - clipY / w) / 2 * HEIGHT] as const;
    return w > 0 && at[0] > 5 && at[0] < WIDTH - 5 && at[1] > 5 && at[1] < HEIGHT - 5 ? at : null;
}

/** Tiles of `pickZoom` in sight, spread over the view, and where they are on the canvas. */
function tilesInSight(map: AutkMap, count = 6): Array<{ tile: TileIndex; at: readonly [number, number] }> {
    const { x, y } = CENTER_TILE;
    const inSight = Array.from({ length: 61 * 61 }, (_, i) => ({ z: PICK_ZOOM, x: x - 30 + i % 61, y: y - 30 + Math.floor(i / 61) }))
        .flatMap(tile => { const at = centerOnCanvas(map, tile); return at ? [{ tile, at }] : []; });
    expect(inSight.length).toBeGreaterThan(count);
    return Array.from({ length: count }, (_, i) => inSight[Math.floor((i + 0.5) * inSight.length / count)]!);
}

const views: Array<[string, View]> = [
    ['flat', { zoom: 17.4 }],
    ['turned', { zoom: 17.4, yaw: 0.5 }],
    ['tilted', { zoom: 17.4, yaw: 0.2, pitch: -0.9 }],
    ['on a sharp screen', { zoom: 17.4, devicePixelRatio: 2 }],
];

describe('selecting tiles of the map', () => {
    it.each(views)('takes the tile drawn under a double-click, and every tile of pickZoom in it: %s', async (_name, view) => {
        const { map, photo, doubleClick } = await openMap(view);
        for (const { tile, at } of tilesInSight(map)) {
            const block = tilesInside(drawnAround(tile));
            expect(await doubleClick(at)).toEqual(block);
            expect([...photo.selectedTiles.tiles()]).toEqual(block);
            expect(await doubleClick(at)).toEqual([]);
        }
    });

    it('takes finer tiles on a sharp screen, where the map draws finer ones', async () => {
        const sizes: number[] = [];
        for (const devicePixelRatio of [1, 2]) {
            const { map, doubleClick } = await openMap({ zoom: 17.4, devicePixelRatio });
            const { length } = await doubleClick([WIDTH / 2, HEIGHT / 2]);
            expect(length).toBe(4 ** (PICK_ZOOM - map.getTileStats('photo')!.zoom!));
            sizes.push(length);
        }
        expect(sizes[1]).toBeLessThan(sizes[0]!);
    });

    it('takes the same tile before its image arrives', async () => {
        holdImages = true;
        const { map, doubleClick } = await openMap({ zoom: 17.4 });
        const [{ tile, at }] = tilesInSight(map, 1) as [{ tile: TileIndex; at: readonly [number, number] }];
        expect(map.getTileStats('photo')!.readyTiles).toBe(0);
        const early = await doubleClick(at);

        holdImages = false;
        held.splice(0).forEach(answer => answer());
        await drawFrames();
        expect(map.getTileStats('photo')!.missingTiles).toBe(0);
        expect(early).toEqual(tilesInside(drawnAround(tile)));
        expect(await doubleClick(at)).toEqual([]);
        expect(await doubleClick(at)).toEqual(early);
    });

    it('completes a block selected in part, and drops one selected whole', async () => {
        const { map, doubleClick } = await openMap({ zoom: 17.4 });
        const [{ tile, at }] = tilesInSight(map, 1) as [{ tile: TileIndex; at: readonly [number, number] }];
        const block = tilesInside(drawnAround(tile));
        map.setSelection('photo', block.slice(3, 7));
        expect(await doubleClick(at)).toEqual(block);
        expect(await doubleClick(at)).toEqual([]);
    });

    it('drops one tile of a block from close up', async () => {
        const { map, doubleClick } = await openMap({ zoom: 18.6 });
        const [{ tile, at }] = tilesInSight(map, 1) as [{ tile: TileIndex; at: readonly [number, number] }];
        expect(drawnAround(tile)).toEqual(tile);
        const block = tilesInside({ z: 17, x: tile.x >> 2, y: tile.y >> 2 });
        map.setSelection('photo', block);
        expect(new Set(await doubleClick(at))).toEqual(new Set(block.filter(t => t.x !== tile.x || t.y !== tile.y)));
    });

    it('takes the tile of pickZoom that holds the one drawn, when the view is closer', async () => {
        const { map, doubleClick } = await openMap({ zoom: 20.4 });
        expect(map.getTileStats('photo')!.zoom).toBe(20);
        const [{ tile, at }] = tilesInSight(map, 1) as [{ tile: TileIndex; at: readonly [number, number] }];
        expect(await doubleClick(at)).toEqual(tilesInside(tile));
    });

    it('clears the selection on a double-click in the sky', async () => {
        const { map, photo, doubleClick } = await openMap({ zoom: 17, pitch: -1.4 });
        map.setSelection('photo', tilesInside(CENTER_TILE));
        expect(await doubleClick([WIDTH / 2, 10])).toEqual([]);
        expect([...photo.selectedTiles.tiles()]).toEqual([]);
    });

    it('takes a tile in the far corner of a tilted view of a region', async () => {
        const { map, doubleClick } = await openMap({ zoom: 9, pitch: -1 }, { pickZoom: 12 });
        const tile = { z: 12, x: 989, y: 1401 };
        const at = centerOnCanvas(map, tile)!;
        expect(Math.hypot(...at)).toBeLessThan(15);
        expect(await doubleClick(at)).toEqual(tilesInside(drawnAround(tile), 12));
    });

    it('takes no pick while the layer is hidden, and picks in the new view once it is shown', async () => {
        const { map, clicks, photo, doubleClick } = await openMap({ zoom: 17.4 });
        const first = await doubleClick([WIDTH / 2, HEIGHT / 2]);
        map.updateRenderInfo('photo', { isSkip: true });
        map.setView({ center: { ...CENTER, longitude: CENTER.longitude + 20 * 360 / 2 ** PICK_ZOOM }, zoom: 17.4 });
        (map.canvas as unknown as FakeCanvas).fire('dblclick', { clientX: WIDTH / 2, clientY: HEIGHT / 2 });
        await drawFrames();
        map.updateRenderInfo('photo', { isSkip: false });
        await drawFrames();
        expect(clicks).toHaveLength(1);
        expect([...photo.selectedTiles.tiles()]).toEqual(first);

        const [{ tile, at }] = tilesInSight(map, 1) as [{ tile: TileIndex; at: readonly [number, number] }];
        expect(new Set(await doubleClick(at))).toEqual(new Set([...first, ...tilesInside(drawnAround(tile))]));
    });

    it('takes a single click when the map picks on one', async () => {
        const { map, clicks, click } = await openMap({ zoom: 17.4 }, {}, 'click');
        const [{ tile, at }] = tilesInSight(map, 1) as [{ tile: TileIndex; at: readonly [number, number] }];
        await click(at);
        expect(clicks).toEqual([{ kind: 'tile', layerId: 'photo', selection: tilesInside(drawnAround(tile)), hit: tile }]);
    });

    it('reports the gesture, and the tile of pickZoom under it, when the map takes both gestures', async () => {
        const { map, clicks, click, doubleClick } = await openMap({ zoom: 17.4 }, {}, 'both');
        const [{ tile, at }] = tilesInSight(map, 1) as [{ tile: TileIndex; at: readonly [number, number] }];
        const [hit] = tilesInside(tile);
        await click(at);
        await doubleClick(at);
        expect(clicks).toEqual([
            { kind: 'tile', layerId: 'photo', selection: tilesInside(drawnAround(tile)), gesture: 'click', hit },
            { kind: 'tile', layerId: 'photo', selection: [], gesture: 'double-click', hit },
        ]);
    });

    it('reports each of those gestures, also one that hits no tile or too many', async () => {
        const sky = await openMap({ zoom: 17, pitch: -1.4 }, {}, 'both');
        await sky.click([WIDTH / 2, 10]);
        expect(sky.clicks).toEqual([{ kind: 'tile', layerId: 'photo', selection: [], gesture: 'click', hit: null }]);

        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const far = await openMap({ zoom: 6 }, {}, 'both');
        const selection = tilesInside({ ...CENTER_TILE, x: CENTER_TILE.x + 1 });
        far.map.setSelection('photo', selection);
        await far.click([WIDTH / 2, HEIGHT / 2]);
        expect(far.clicks).toEqual([{ kind: 'tile', layerId: 'photo', selection, gesture: 'click', hit: tilesInside(CENTER_TILE)[0] }]);
    });

    it('takes back the addresses that it sent', async () => {
        const { map, clicks, photo, doubleClick } = await openMap({ zoom: 17.4 });
        const sent = await doubleClick([200, 150]);
        const both = await doubleClick([600, 450]);
        expect(both.length).toBeGreaterThan(sent.length);
        map.setSelection('photo', []);
        expect([...photo.selectedTiles.tiles()]).toEqual([]);
        map.setSelection('photo', both);
        expect([...photo.selectedTiles.tiles()]).toEqual(both);
        expect(clicks).toHaveLength(2); // a call sends no event
    });

    it('changes nothing for a tile with more tiles than can be selected', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { map, clicks, hovers, photo, moveTo } = await openMap({ zoom: 6 });
        const selection = tilesInside(CENTER_TILE);
        map.setSelection('photo', selection);
        map.updateRenderInfo('photo', { isHover: true });
        await moveTo([400, 300]);
        expect([...photo.hoveredTiles.tiles()]).toEqual([]);
        expect(hovers).toEqual([]);

        (map.canvas as unknown as FakeCanvas).fire('dblclick', { clientX: 400, clientY: 300 });
        await drawFrames();
        expect([...photo.selectedTiles.tiles()]).toEqual(selection);
        expect(clicks).toEqual([]);
        expect(warn).toHaveBeenCalledExactlyOnceWith(
            "Layer 'photo': at most 1048576 tiles of zoom 19 can be selected or hovered at once, so nothing changed.");
    });

    it('selects on one layer at a time', async () => {
        const { map, photo, doubleClick } = await openMap({ zoom: 17.4 });
        loadParks(map);
        expect(await doubleClick([400, 300])).not.toEqual([]);

        map.updateRenderInfo('parks', { isClick: true });
        expect(photo.layerRenderInfo.isClick).toBe(false);
        expect([...photo.selectedTiles.tiles()]).toEqual([]);

        map.updateRenderInfo('photo', { isClick: true });
        expect(map.activeClickLayer).toBe(photo);
        expect(await doubleClick([400, 300])).not.toEqual([]);
        map.updateRenderInfo('photo', { isClick: false });
        expect([...photo.selectedTiles.tiles()]).toEqual([]);
    });

    it('keeps tile zero separate from feature IDs and forwards compact selections across layers', async () => {
        const { map, photo } = await openMap({ zoom: 17.4 });
        const parks = loadParks(map);
        const zero = { z: PICK_ZOOM, x: 0, y: 0 };
        const ids = map.getFeatureIds('parks');
        expect(ids).toEqual([0]);
        map.setSelection('parks', ids);
        map.setSelection('photo', [zero]);
        map.setSelection('photo', ids);
        map.setSelection('parks', photo.selectedTiles);
        expect(parks.highlightedIds).toEqual([0]);
        expect(photo.selectedTiles.has(zero)).toBe(true);
        map.setHover('photo', [zero]);
        map.setHover('photo', ids);
        expect(photo.hoveredTiles.has(zero)).toBe(true);
        map.setSelection('photo', [{ z: PICK_ZOOM - 10, x: 0, y: 0 }]);
        const snapshot = photo.selectedTiles;
        expect(snapshot.size).toBe(1048576);
        map.setSelection('photo', []);
        map.setSelection('photo', snapshot);
        expect([...photo.selectedTiles.blocks()]).toEqual([{ z: PICK_ZOOM - 10, x: 0, y: 0 }]);
        map.loadTiles('other', { source: { bandCount: 1, attribution: 'Test', loadBands: async () => null }, pickZoom: PICK_ZOOM });
        const other = map.layerManager.searchByLayerId('other') as TileLayer;
        map.setSelection('other', snapshot);
        expect(other?.selectedTiles.size).toBe(1048576);
        map.setSelection('photo', []);
        expect(other?.selectedTiles.has(zero)).toBe(true);
    });

    it.each(['hide', 'disable', 'remove', 'destroy', 'move'])('drops a resolved tile click before delivery on %s', async change => {
        const { map, photo, clicks } = await openMap({ zoom: 17.4 });
        (map.canvas as unknown as FakeCanvas).fire('dblclick', { clientX: 400, clientY: 300 });
        const due = [...frames.values()];
        expect(due.length).toBeGreaterThan(0);
        frames.clear();
        for (const draw of due) draw(performance.now());
        if (change === 'move') {
            map.setView({ center: CENTER, zoom: 15 });
            map.camera.update();
        }
        if (change === 'hide') map.updateRenderInfo('photo', { isSkip: true });
        if (change === 'disable') map.updateRenderInfo('photo', { isClick: false });
        if (change === 'remove') map.removeLayer('photo');
        if (change === 'destroy') map.destroy();
        await Promise.resolve();
        expect(photo.hasSelection).toBe(false);
        expect(clicks).toEqual([]);
    });

    it('leaves tiles alone when code selects parts of a mesh', async () => {
        const { map, photo } = await openMap({ zoom: 17.4 });
        map.setComponentSelection('photo', [1, 2]);
        expect([...photo.selectedTiles.tiles()]).toEqual([]);
    });
});

/** Adds a layer with one polygon to the map. */
function loadParks(map: AutkMap): VectorLayer {
    const collection: FeatureCollection = { type: 'FeatureCollection', features: [{ type: 'Feature', ...{ autkId: 0 }, properties: {},
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [100, 0], [100, 100], [0, 0]]] } }] };
    map.loadCollection('parks', { collection, type: 'polygons' });
    return map.layerManager.searchByLayerId('parks') as VectorLayer;
}

describe('hovering tiles of the map', () => {
    async function openHoverMap(view: View = { zoom: 17.4 }): Promise<OpenMap> {
        const opened = await openMap(view);
        opened.map.updateRenderInfo('photo', { isHover: true });
        return opened;
    }

    it('lights the tiles a double-click would take, and says so when they change', async () => {
        const { map, hovers, photo, moveTo, leave, doubleClick } = await openHoverMap();
        await moveTo([400, 300]);
        const [first] = hovers;
        expect(first).toEqual({ kind: 'tile', layerId: 'photo', selection: [...photo.hoveredTiles.tiles()], source: 'pointer' });
        expect([...photo.selectedTiles.tiles()]).toEqual([]);

        const { frameCount } = map.renderStats;
        await moveTo([401, 301]); // still in the same tile
        expect(hovers).toHaveLength(1);
        expect(map.renderStats.frameCount).toBe(frameCount); // the scene is not drawn again
        await moveTo([10, 10]);
        expect(hovers).toHaveLength(2);
        expect(map.renderStats.frameCount).toBeGreaterThan(frameCount);
        expect(hovers[1]!.selection).not.toEqual(first!.selection);

        await leave();
        expect(hovers).toHaveLength(3);
        expect(hovers[2]).toEqual({ kind: 'tile', layerId: 'photo', selection: [], source: 'pointer' });
        expect([...photo.hoveredTiles.tiles()]).toEqual([]);
        expect(await doubleClick([400, 300])).toEqual(first!.selection);
    });

    it('lights tiles from code too', async () => {
        const { map, hovers, photo } = await openHoverMap();
        map.setHover('photo', pair);
        expect([...photo.hoveredTiles.tiles()]).toEqual(pair);
        map.setHover('photo', []);
        expect([...photo.hoveredTiles.tiles()]).toEqual([]);
        expect(hovers).toEqual([
            { kind: 'tile', layerId: 'photo', selection: pair, source: 'api' }, { kind: 'tile', layerId: 'photo', selection: [], source: 'api' },
        ]);
    });

    it('says nothing when the pointer comes over the tiles that code lit', async () => {
        const { map, hovers, photo, moveTo } = await openHoverMap();
        await moveTo([400, 300]);
        const block = [...photo.hoveredTiles.tiles()];
        await moveTo([10, 10]);
        map.setHover('photo', [...block].reverse()); // in whatever order code lists them
        await drawFrames();
        hovers.length = 0;
        const { frameCount } = map.renderStats;

        await moveTo([400, 300]);
        expect(hovers).toEqual([]);
        expect(map.renderStats.frameCount).toBe(frameCount);
        expect([...photo.hoveredTiles.tiles()]).toEqual(block);

        await moveTo([10, 10]);
        expect(hovers).toEqual([{ kind: 'tile', layerId: 'photo', selection: [...photo.hoveredTiles.tiles()], source: 'pointer' }]);
        expect([...photo.hoveredTiles.tiles()]).not.toEqual(block);
    });

    it('lights no more tiles from code than can be selected', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { map, hovers, photo } = await openHoverMap();
        map.setHover('photo', pair);
        map.setHover('photo', [{ z: PICK_ZOOM - 11, x: 0, y: 0 }]);
        expect([...photo.hoveredTiles.tiles()]).toEqual(pair);
        expect(hovers).toHaveLength(1);
        expect(warn).toHaveBeenCalledExactlyOnceWith(
            "Layer 'photo': at most 1048576 tiles of zoom 19 can be selected or hovered at once, so nothing changed.");
    });

    it('leaves a hover that code set on another layer while the pointer is over no tile', async () => {
        const { map, hovers, moveTo } = await openHoverMap({ zoom: 17, pitch: -1.4 });
        const parks = loadParks(map) as unknown as { hoveredIds: number[] };
        map.setHover('parks', map.getFeatureIds('parks'));
        await moveTo([WIDTH / 2, 10]); // the sky
        expect(parks.hoveredIds).toEqual([0]);
        expect(hovers.map(({ layerId }) => layerId)).toEqual(['parks']);

        await moveTo([WIDTH / 2, HEIGHT - 10]);
        expect(parks.hoveredIds).toEqual([]);
        expect(hovers.map(({ layerId }) => layerId)).toEqual(['parks', 'photo']);
    });

    it('works beside clicks on another layer, and the other way around', async () => {
        const { map, hovers, photo, moveTo, doubleClick } = await openHoverMap();
        const parks = loadParks(map);
        map.updateRenderInfo('parks', { isClick: true });
        map.setSelection('parks', map.getFeatureIds('parks'));
        await moveTo([400, 300]);
        expect(hovers).toEqual([{ kind: 'tile', layerId: 'photo', selection: [...photo.hoveredTiles.tiles()], source: 'pointer' }]);
        expect(parks.highlightedIds).toEqual([0]);

        map.updateRenderInfo('parks', { isHover: true });
        expect([...photo.hoveredTiles.tiles()]).toEqual([]);
        expect(hovers[1]).toEqual({ kind: 'tile', layerId: 'photo', selection: [], source: 'pointer' });
        map.updateRenderInfo('photo', { isClick: true });
        expect(await doubleClick([400, 300])).toEqual(hovers[0]!.selection);
        expect(map.activeHoverLayer).toBe(parks);
    });
});

describe('tiles on a map with terrain', () => {
    const terrain = { source: { property: 'height', collection: { type: 'FeatureCollection', bbox: [0, 0, 100, 100], features: [
        { type: 'Feature', geometry: null, properties: { rasterResX: 2, rasterResY: 2, height: [1, 2, 3, 4] } },
    ] } as FeatureCollection<null> } };
    /** Watches the console, and counts how often the map refused to select tiles. */
    function countRefusals(): () => number {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        return () => warn.mock.calls.filter(([text]) => text === "Layer 'photo': tiles cannot be selected on a map with terrain.").length;
    }

    it('are not selected, and can be again without the terrain', async () => {
        const refusals = countRefusals();
        const { map, photo, clicks, hovers, doubleClick } = await openMap({ zoom: 17.4 });
        await doubleClick([400, 300]);
        map.updateRenderInfo('photo', { isHover: true });
        map.setHover('photo', [CENTER_TILE]);

        map.loadTerrain(terrain);
        expect(photo.layerRenderInfo).toMatchObject({ isClick: false, isHover: false });
        expect(clicks.at(-1)).toMatchObject({ kind: 'tile', selection: [], hit: null });
        expect(hovers.at(-1)).toMatchObject({ kind: 'tile', selection: [] });
        expect([...photo.selectedTiles.tiles()]).toEqual([]);
        map.setSelection('photo', tilesInside(CENTER_TILE));
        map.setHover('photo', tilesInside(CENTER_TILE));
        expect([...photo.selectedTiles.tiles(), ...photo.hoveredTiles.tiles()]).toEqual([]);
        expect(refusals()).toBe(0);
        map.updateRenderInfo('photo', { isClick: true, opacity: 0.5 });
        expect(refusals()).toBe(1);
        expect(photo.layerRenderInfo).toMatchObject({ isClick: false, opacity: 0.5 });

        map.removeTerrain();
        map.updateRenderInfo('photo', { isClick: true });
        expect(await doubleClick([400, 300])).not.toEqual([]);
    });

    it('are not selected either when they are loaded after it', async () => {
        const refusals = countRefusals();
        const { map } = await openMap({ zoom: 17.4 });
        map.removeLayer('photo');
        map.loadTerrain(terrain);
        map.loadTiles('photo', { source: { urlTemplate: 'https://tiles.example/{z}/{x}/{y}', attribution: '© Example' } });
        map.updateRenderInfo('photo', { isHover: true });
        expect(map.layerManager.searchByLayerId('photo')!.layerRenderInfo.isHover).toBeFalsy();
        expect(refusals()).toBe(1);
    });
});
