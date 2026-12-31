import { EventEmitter, crsToLonLat, lonLatToCrs } from '@urban-toolkit/autk-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MapBounds, MapOptions } from '../../../../src/api';
import { placeShapes, INSTANCE_FLOATS, INSTANCE_KINDS, type DrawnShape } from '../../../../src/drawn-shapes';
import { MouseEvents } from '../../../../src/events-mouse';
import type { Layer } from '../../../../src/layer';
import { LayerManager } from '../../../../src/layer-manager';
import { AutkMap } from '../../../../src/map';
import { MapCamera } from '../../../../src/map-camera';
import type { Triangles3DLayer } from '../../../../src/layer-triangles3D';
import { buildingMask } from '../../../../src/lens-buildings';
import type { LensShape } from '../../../../src/lens-geometry';
import { MapLens } from '../../../../src/map-lens';
import { MapPickingController } from '../../../../src/map-picking';
import { MapEvent, type LensEventData, type MapEventRecord } from '../../../../src/types-events';

type XY = [number, number];

const WIDTH = 800, HEIGHT = 600;
/** The map's origin, in meters. Lenses below are given from it. */
const ORIGIN = lonLatToCrs('EPSG:3857', -43.2, -22.4);
/** Takes up about the middle third of the canvas. */
const LENS: MapBounds = [-900, -700, 900, 700];

const fromOrigin = ([minX, minY, maxX, maxY]: MapBounds, sign = 1): MapBounds =>
    [minX + sign * ORIGIN[0], minY + sign * ORIGIN[1], maxX + sign * ORIGIN[0], maxY + sign * ORIGIN[1]];

beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    for (const name of ['window', 'document']) vi.stubGlobal(name, { addEventListener: () => {} });
});
afterEach(() => vi.unstubAllGlobals());

/**
 * The parts of an AutkMap that the lens and the pointer read, over a real camera 5 km from the origin, which stays in
 * the middle of the canvas. Tilt and turn are in radians, from straight down and from north up.
 */
function mapWithLens(
    lens: MapBounds | null = LENS,
    { tilt = 0, turned = 0, shown = 1, pickOn = 'click' }: { tilt?: number; turned?: number; shown?: number; pickOn?: MapOptions['pickOn'] } = {},
) {
    const camera = new MapCamera(vi.fn());
    camera.resize(WIDTH, HEIGHT);
    const north = [-Math.sin(turned), Math.cos(turned)], back = -5000 * Math.sin(tilt);
    camera.resetCamera([...north, 0], [0, 0, 0], [north[0] * back, north[1] * back, 5000 * Math.cos(tilt)]);
    camera.update();
    const pan = vi.spyOn(camera, 'translate'), turn = vi.spyOn(camera, 'yaw');
    const captured = new Set<number>();
    const listeners: Record<string, (event: unknown) => void> = {};
    const canvas = {
        style: { cursor: 'help', touchAction: '', getPropertyValue: () => '', setProperty: () => {} },
        listeners,
        addEventListener: (type: string, listener: (event: unknown) => void) => { listeners[type] = listener; },
        focus: vi.fn(),
        // The page can show the canvas smaller or larger than its layout.
        getBoundingClientRect: () => ({ left: 0, top: 0, width: WIDTH * shown, height: HEIGHT * shown }),
        setPointerCapture: (id: number) => captured.add(id),
        hasPointerCapture: (id: number) => captured.has(id),
        releasePointerCapture: (id: number) => captured.delete(id),
    };
    const pick = vi.fn();
    let shapes: (() => readonly DrawnShape[]) | null = null;
    const map: AutkMap = Object.assign(Object.create(AutkMap.prototype), {
        _canvas: canvas, _camera: camera, _workspaceCrs: 'EPSG:3857',
        _layerManager: { hasOrigin: true, origin: ORIGIN, layers: [{ layerRenderInfo: { isClick: true } }] },
        _renderer: { canvas, cssWidth: WIDTH, cssHeight: HEIGHT },
        _mapEvents: new EventEmitter<MapEventRecord>(),
        _selectionTool: 'none',
        requestRender: vi.fn(),
        requestPickingFrame: pick,
        emitCameraEvent: vi.fn(),
        setDrawnShapes: (_tool: object, read: typeof shapes) => { shapes = read; },
    });
    Object.assign(map, { lensTool: new MapLens(map) });
    if (lens) map.setLens(fromOrigin(lens));
    const events: LensEventData[] = [];
    map.events.on(MapEvent.LENS, event => events.push(event));

    const input = new MouseEvents(map, pickOn);
    input.bindEvents();
    const press = (key: string) => canvas.listeners.keydown({ key, preventDefault: vi.fn() });
    const send = (type: string, [x, y]: XY, options: Partial<PointerEvent> = {}) => {
        const event = {
            type, target: canvas, clientX: x * shown, clientY: y * shown, pointerId: 1, pointerType: 'mouse', timeStamp: 10,
            button: 0, buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0, shiftKey: false,
            preventDefault: vi.fn(), stopPropagation: vi.fn(), ...options,
        } as unknown as PointerEvent;
        if (type === 'pointerdown') input.pointerDown(event);
        else if (type === 'pointermove') input.pointerMove(event);
        else input.pointerUp(event);
    };
    const drag = (from: XY, to: XY, options?: Partial<PointerEvent>) => {
        send('pointerdown', from, options);
        send('pointermove', to, options);
        send('pointerup', to, options);
    };
    return {
        map, canvas, events, send, drag, press, pan, turn, pick, input, captured,
        /** The ground under a point of the canvas layout, from the origin. */
        ground: ([x, y]: XY) => map.groundAt(x / WIDTH, 1 - y / HEIGHT)!,
        /** The point of the canvas layout over a place on the ground. */
        canvasAt: ([x, y]: XY): XY => {
            const [px, py] = map.lonLatToScreen(...crsToLonLat('EPSG:3857', x + ORIGIN[0], y + ORIGIN[1]))!;
            return [px / shown, py / shown];
        },
        lens: () => map.lens && fromOrigin(map.lens, -1),
        painted: () => {
            const data = placeShapes(map, shapes?.() ?? []);
            return Array.from({ length: data.length / INSTANCE_FLOATS }, (_, i) => data.slice(i * INSTANCE_FLOATS, (i + 1) * INSTANCE_FLOATS));
        },
    };
}

function expectBounds(actual: MapBounds | null, expected: MapBounds) {
    expect(actual).not.toBeNull();
    actual!.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 1));
}

describe('dragging the lens', () => {
    it.each([
        ['seen from above', {}],
        ['in a tilted view', { tilt: 0.8 }],
        ['in a turned and tilted view', { tilt: 0.5, turned: 0.8 }],
        ['on a canvas that the page shows at half its size', { shown: 0.5 }],
    ])('keeps the ground taken hold of under the pointer, %s', (_name, view) => {
        const { drag, ground, canvasAt, lens, events, pan, map } = mapWithLens(LENS, view);
        const from = canvasAt([100, 50]), to: XY = [from[0] + 60, from[1] - 40];
        const start = ground(from), end = ground(to);
        drag(from, to);
        const dx = end[0] - start[0], dy = end[1] - start[1];
        expect(Math.hypot(dx, dy)).toBeGreaterThan(100);
        expectBounds(lens(), [LENS[0] + dx, LENS[1] + dy, LENS[2] + dx, LENS[3] + dy]);
        expect(events.map(({ phase, source }) => [phase, source])).toEqual([['start', 'pointer'], ['move', 'pointer'], ['end', 'pointer']]);
        expectBounds(events[0].bounds, fromOrigin(LENS));
        expect(events[2].bounds).toEqual(map.lens);
        expect(pan).not.toHaveBeenCalled();
    });

    it.each<[string, XY, (dx: number, dy: number) => MapBounds]>([
        ['right side', [900, 100], (dx) => [-900, -700, 900 + dx, 700]],
        ['left side', [-900, 100], (dx) => [-900 + dx, -700, 900, 700]],
        ['upper side', [100, 700], (_, dy) => [-900, -700, 900, 700 + dy]],
        ['lower side', [100, -700], (_, dy) => [-900, -700 + dy, 900, 700]],
        ['upper left corner', [-900, 700], (dx, dy) => [-900 + dx, -700, 900, 700 + dy]],
        ['lower right corner', [900, -700], (dx, dy) => [-900, -700 + dy, 900 + dx, 700]],
    ])('resizes it by its %s', (_name, at, expected) => {
        const { drag, ground, canvasAt, lens } = mapWithLens(LENS, { tilt: 0.3 });
        // A few pixels beside the side, outside the lens or inside it, still take hold of it.
        const [px, py] = canvasAt(at), from: XY = [px + 3, py + 3], to: XY = [px + 33, py - 27];
        const start = ground(from), end = ground(to);
        drag(from, to);
        expectBounds(lens(), expected(end[0] - start[0], end[1] - start[1]));
    });

    it('stops a side before the opposite one', () => {
        const { drag, canvasAt, lens } = mapWithLens();
        drag(canvasAt([900, 0]), canvasAt([-2000, 0]));
        const [minX, , maxX] = lens()!;
        expect(minX).toBeCloseTo(-900, 1);
        expect(maxX).toBeGreaterThan(minX);
        expect(maxX - minX).toBeLessThan(100);
    });

    it('can still be moved by its middle when it looks tiny', () => {
        const { drag, canvasAt, lens } = mapWithLens([-20, -20, 20, 20]);
        const [x, y] = canvasAt([0, 0]);
        drag([x, y], [x + 50, y]);
        const [minX, minY, maxX, maxY] = lens()!;
        expect(maxX - minX).toBeCloseTo(40, 1);
        expect(maxY - minY).toBeCloseTo(40, 1);
        expect(minX).toBeGreaterThan(20);
    });

    it('leaves what is held on the canvas when the pointer leaves it', () => {
        const { drag, ground, canvasAt, lens } = mapWithLens();
        const from = canvasAt([0, 0]);
        drag(from, [5000, from[1]]);
        const edge = ground([WIDTH, from[1]]);
        expectBounds(lens(), [LENS[0] + edge[0], LENS[1], LENS[2] + edge[0], LENS[3]]);
    });

    it('counts every move from the press, so a listener can place the lens itself', () => {
        const { map, send, canvasAt, lens } = mapWithLens();
        const snap = (value: number) => Math.round(value / 500) * 500;
        map.events.on(MapEvent.LENS, ({ bounds, source }) => {
            if (source === 'pointer') map.setLens(bounds!.map(snap) as MapBounds);
        });
        const [x, y] = canvasAt([0, 0]);
        send('pointerdown', [x, y]);
        for (let step = 1; step <= 20; step++) send('pointermove', [x + step * 5, y]);
        send('pointerup', [x + 100, y]);
        // Counted from the snapped lens instead, steps this short would never leave the first place.
        expect(lens()![0]).toBeGreaterThan(LENS[0] + 400);
        expect(map.lens!.every(value => value % 500 === 0)).toBe(true);
    });

    it('puts the lens back when the drag is cancelled', () => {
        const { send, canvasAt, lens, events, input, captured, press } = mapWithLens();
        const [x, y] = canvasAt([0, 0]);
        press('Escape');
        expect(events).toHaveLength(0);
        for (const cancel of [() => send('pointercancel', [x + 80, y]), () => input.cancelGesture(), () => press('Escape')]) {
            events.length = 0;
            send('pointerdown', [x, y]);
            send('pointermove', [x + 80, y]);
            expect(lens()![0]).toBeGreaterThan(LENS[0] + 100);
            cancel();
            expectBounds(lens(), LENS);
            expect(events.at(-1)).toMatchObject({ phase: 'end', source: 'pointer' });
            send('pointermove', [x + 120, y], { buttons: 0 });
            expectBounds(lens(), LENS);
            captured.clear();
        }
    });

    it('stops when a listener takes the lens away', () => {
        const { map, drag, canvasAt, events } = mapWithLens();
        map.events.on(MapEvent.LENS, ({ phase }) => { if (phase === 'start') map.setLens(null); });
        const [x, y] = canvasAt([0, 0]);
        drag([x, y], [x + 80, y]);
        expect(map.lens).toBeNull();
        expect(events.map(({ phase, bounds }) => [phase, bounds === null])).toEqual([['start', false], ['end', true]]);
    });
});

describe('the map around the lens', () => {
    it('pans outside the lens, and turns with Shift inside it', () => {
        const { drag, canvasAt, lens, pan, turn } = mapWithLens();
        const outside = canvasAt([1500, 0]), inside = canvasAt([0, 0]);
        drag(outside, [outside[0] - 30, outside[1]]);
        expect(pan).toHaveBeenCalledOnce();
        drag(inside, [inside[0] + 30, inside[1]], { shiftKey: true });
        expect(turn).toHaveBeenCalledOnce();
        expectBounds(lens(), LENS);
    });

    it('pans when no side of the lens is in view', () => {
        const { drag, lens, pan, canvas, send } = mapWithLens([-90_000, -90_000, 90_000, 90_000]);
        send('pointermove', [400, 300], { buttons: 0 });
        expect(canvas.style.cursor).toBe('help');
        drag([400, 300], [450, 300]);
        expect(pan).toHaveBeenCalledOnce();
        expectBounds(lens(), [-90_000, -90_000, 90_000, 90_000]);
    });

    it('leaves the pointer to an editing tool', () => {
        const { map, send, drag, canvasAt, canvas, lens, pan } = mapWithLens();
        Object.assign(map, { _selectionTool: 'move' });
        const at = canvasAt([0, 0]);
        send('pointermove', at, { buttons: 0 });
        expect(canvas.style.cursor).toBe('help');
        drag(at, [at[0] + 30, at[1]]);
        expect(pan).toHaveBeenCalledOnce();
        expectBounds(lens(), LENS);
    });

    it('still picks at a press that does not move the lens', () => {
        const { send, drag, canvasAt, pick, events } = mapWithLens();
        const at = canvasAt([0, 0]);
        send('pointerdown', at);
        send('pointerup', at);
        expect(pick).toHaveBeenCalledOnce();
        expect(events).toHaveLength(0);
        drag(at, [at[0] + 30, at[1]]);
        expect(pick).toHaveBeenCalledOnce();
    });

    it('follows one finger, and leaves the lens to a pinch at the second', () => {
        const { send, canvasAt, lens, events, pan } = mapWithLens();
        const touch = { pointerType: 'touch', isPrimary: true } as const;
        const [x, y] = canvasAt([0, 0]);
        send('pointerdown', [x, y], touch);
        send('pointermove', [x + 5, y], touch);
        expect(events).toHaveLength(0);
        // Once past the slack of a tap, every pixel counts.
        for (const step of [20, 21, 22]) send('pointermove', [x + step, y], touch);
        expect(events.map(({ phase }) => phase)).toEqual(['start', 'move', 'move', 'move']);
        send('pointerdown', [x + 150, y], { ...touch, pointerId: 2, isPrimary: false });
        expect(events.at(-1)!.phase).toBe('end');
        const left = lens();
        send('pointermove', [x - 60, y], touch);
        send('pointerup', [x - 60, y], touch);
        send('pointermove', [x + 180, y], { ...touch, pointerId: 2 });
        send('pointerup', [x + 180, y], { ...touch, pointerId: 2 });
        expect(lens()).toEqual(left);
        expect(pan).toHaveBeenCalled();
    });

    it('shows on the cursor what a press takes hold of, and gives the page its own back', () => {
        const over = (at: XY, view = {}) => {
            const { send, canvasAt, canvas } = mapWithLens(LENS, view);
            send('pointermove', canvasAt(at), { buttons: 0 });
            const { cursor } = canvas.style;
            send('pointermove', canvasAt([1700, 0]), { buttons: 0 });
            expect(canvas.style.cursor).toBe('help');
            return cursor;
        };
        expect(over([0, 0])).toBe('grab');
        expect(over([900, 0])).toBe('ew-resize');
        expect(over([0, -700])).toBe('ns-resize');
        expect(over([900, 700])).toBe('nesw-resize');
        expect(over([-900, 700])).toBe('nwse-resize');
        // On a map turned a quarter, the right side of the lens is above or below its middle.
        expect(over([900, 0], { turned: Math.PI / 2 })).toBe('ns-resize');
        expect(over([900, 700], { turned: Math.PI / 2 })).toBe('nwse-resize');
    });

    it('shows that it holds the lens while it is dragged', () => {
        const { send, canvasAt, canvas } = mapWithLens();
        const [x, y] = canvasAt([0, 0]);
        send('pointermove', [x, y], { buttons: 0 });
        send('pointerdown', [x, y]);
        send('pointermove', [x + 30, y]);
        expect(canvas.style.cursor).toBe('grabbing');
        send('pointerup', [x + 30, y]);
        expect(canvas.style.cursor).toBe('grab');
    });
});

describe('setLens', () => {
    it('is shared by linked maps, and a link both ways settles', () => {
        const maps = [mapWithLens(), mapWithLens(), mapWithLens()];
        for (const { map } of maps) {
            map.events.on(MapEvent.LENS, ({ bounds }) => { for (const other of maps) other.map.setLens(bounds); });
        }
        const [first, second, third] = maps;
        const [x, y] = first.canvasAt([0, 0]);
        first.drag([x, y], [x + 40, y + 25]);
        expect(first.map.lens![0]).toBeGreaterThan(LENS[0] + ORIGIN[0] + 50);
        expect(second.map.lens).toEqual(first.map.lens);
        expect(third.map.lens).toEqual(first.map.lens);
        expect(second.events).toEqual([{ bounds: first.map.lens, phase: 'end', source: 'api' }]);
        first.map.setLens(null);
        expect(third.map.lens).toBeNull();
    });

    it('draws a solid outline with a marker at each corner, until it is taken away', () => {
        const { map, painted, canvasAt } = mapWithLens();
        const kind = (name: keyof typeof INSTANCE_KINDS) => painted().filter(values => values[10] === INSTANCE_KINDS[name]);
        const corners = [[-900, -700], [900, -700], [900, 700], [-900, 700]] as XY[];
        const markers = kind('marker');
        expect(markers).toHaveLength(4);
        markers.forEach((values, i) => canvasAt(corners[i]).forEach((value, axis) => expect(values[axis]).toBeCloseTo(value, 1)));
        expect(kind('lens')).toHaveLength(4);
        expect(painted()).toHaveLength(8);
        map.setLens(null);
        expect(painted()).toHaveLength(0);
    });

    it('draws the sides that run behind the camera up to there', () => {
        const { map, painted, canvasAt } = mapWithLens([-900, -60_000, 900, 700], { tilt: 0.9 });
        expect(map.lonLatToScreen(...crsToLonLat('EPSG:3857', ORIGIN[0] + 900, ORIGIN[1] - 60_000))).toBeNull();
        const sides = painted().filter(values => values[10] === INSTANCE_KINDS.lens);
        // The far side, and the two that come from it toward the viewer and past the lower edge of the canvas.
        expect(sides).toHaveLength(3);
        const [x, y] = canvasAt([900, -500]);
        const passes = sides.filter(([ax, ay, bx, by]) => {
            const along = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2);
            return along > 0 && along < 1 && Math.hypot(ax + along * (bx - ax) - x, ay + along * (by - ay) - y) < 0.5;
        });
        expect(passes).toHaveLength(1);
        expect(Math.max(passes[0][1], passes[0][3])).toBeGreaterThan(HEIGHT);
    });

    it('keeps the bounds it is given and gives out copies', () => {
        const { map, events } = mapWithLens(null);
        const bounds = fromOrigin(LENS);
        map.setLens(bounds);
        bounds[0] = 0;
        map.lens![1] = 0;
        events[0].bounds![2] = 0;
        expect(map.lens).toEqual(fromOrigin(LENS));
    });

    it('refuses bounds that hold no ground', () => {
        const { map } = mapWithLens();
        for (const bounds of [[0, 0, 0, 10], [10, 0, 0, 10], [0, 0, NaN, 10], [0, 0, 10]]) {
            expect(() => map.setLens(bounds as unknown as MapBounds)).toThrow(/minX < maxX/);
        }
        expect(() => map.setLens([-Infinity, 0, Infinity, 10])).toThrow(/workspace CRS/);
        expect(map.lens).toEqual(fromOrigin(LENS));
    });

    it('can be set before the map has an origin, which its layers are then measured from', () => {
        const { map, send, canvas } = mapWithLens();
        expectBounds(map.lensTool.local, LENS);
        Object.assign(map, { _layerManager: new LayerManager() });
        map.setLens(fromOrigin([0, 0, 50, 50]));
        expect(map.lensTool.local).toBeNull();
        send('pointermove', [400, 300], { buttons: 0 });
        expect(canvas.style.cursor).toBe('help');
    });
});

it('picks nothing of a layer where the lens leaves it out', async () => {
    const { map, canvasAt } = mapWithLens();
    const setSelection = vi.fn(), toggleHighlightedIds = vi.fn();
    const layer = {
        layerInfo: { id: 'lots' }, layerRenderInfo: { isLens: true }, components: [{ autkId: 7 }], highlightedIds: [0],
        pickingRevision: 0, setSelection, toggleHighlightedIds,
    };
    const controller = new MapPickingController({ readPickingResults: async () => [0] } as never,
        { searchByLayerId: () => layer } as never, map.events, undefined, undefined,
        (target: Layer, x, y) => map.lensTool.hides(target.layerRenderInfo.isLens, x, y));
    const hitAt = async (at: XY) => {
        const onHover = vi.fn();
        const [x, y] = canvasAt(at);
        controller.resolvePickingReadback({ layer, pickableLayer: layer, x, y, onHover } as never, 0);
        await Promise.resolve();
        return onHover.mock.calls[0][0];
    };
    expect(await hitAt([0, 0])).toBe(0);
    expect(await hitAt([1500, 0])).toBeNull();
    layer.layerRenderInfo.isLens = false;
    expect(await hitAt([1500, 0])).toBe(0);
    layer.layerRenderInfo.isLens = true;
    map.setLens(null);
    expect(await hitAt([0, 0])).toBeNull();
});

describe('named workspace lenses', () => {
    it('keeps snapshots detached and validates all shapes before replacing the current state', () => {
        const { map } = mapWithLens();
        const lenses = map.lenses;
        const center: XY = [...ORIGIN];
        lenses.set('circle', { shape: { type: 'circle', center, radius: 300 } });
        center[0] = 0;
        const snapshot = lenses.getState();
        expect(lenses.get('circle')!.shape).toMatchObject({ center: ORIGIN });
        lenses.setVisible('circle', false);
        lenses.setActive('circle');
        const before = lenses.getState();
        const bad = structuredClone(snapshot);
        bad.lenses[1].shape = { type: 'circle', center: [0,0], radius: -1 };
        expect(() => lenses.restore(bad)).toThrow(/radius/);
        expect(() => lenses.restore({ ...snapshot, crs:'EPSG:4326' })).toThrow(/snapshot/);
        expect(() => lenses.setOrder(['circle','circle'])).toThrow(/once/);
        expect(lenses.getState()).toEqual(before);
        lenses.clear();
        lenses.restore(JSON.parse(JSON.stringify(snapshot)));
        expect(lenses.getState()).toEqual(snapshot);
        expect(map.lens).toEqual(fromOrigin(LENS));
    });

    it('picks the frontmost editable lens and preserves the default rectangle', () => {
        const { map, drag, canvasAt } = mapWithLens();
        const center: XY = [...ORIGIN];
        map.lenses.set('circle', { shape: { type: 'circle', center, radius: 400 } });
        const initial = map.lens;
        const [x,y] = canvasAt([0,0]);
        drag([x,y],[x+15,y]);
        expect(map.lenses.get('circle')!.shape).not.toMatchObject({ center });
        expect(map.lens).toEqual(initial);
        map.lenses.setOrder(['circle','default']);
        drag([x,y],[x-25,y]);
        expect(map.lens).not.toEqual(initial);
    });

    it('validates holes and rejects self-crossing edits without moving a valid polygon', () => {
        const { map, canvasAt } = mapWithLens(null);
        const loop = (half: number) => [[-half,-half],[half,-half],[half,half],[-half,half],[-half,-half]]
            .map(([x,y]) => [ORIGIN[0]+x,ORIGIN[1]+y]);
        const polygon = (coordinates: number[][][]) => map.lenses.set('area', {
            shape: { type:'polygon', geometry:{ type:'Polygon',coordinates } },
        });
        polygon([loop(600),loop(100)]);
        const before = map.lenses.list();
        const ring = loop(600);
        expect(() => polygon([[ring[0],ring[2],ring[1],ring[3],ring[0]]])).toThrow();
        expect(() => polygon([loop(100),loop(600)])).toThrow();
        expect(map.lenses.list()).toEqual(before);
        expect(map.lensTool.hides('area',...canvasAt([0,0]))).toBe(true);
        expect(map.lensTool.hides('area',...canvasAt([300,0]))).toBe(false);
    });

    it('links named lenses without feedback and rolls back keyboard edits', () => {
        const { map } = mapWithLens(null);
        const peer = mapWithLens(null).map;
        const changes = vi.fn();
        const off = peer.lenses.subscribe(changes);
        for (const [a,b] of [[map,peer],[peer,map]]) a.events.on(MapEvent.LENS_CHANGE, ({id,lens}) => {
            if (lens) b.lenses.set(id,lens);
            else b.lenses.remove(id);
        });
        map.lenses.set('test',{shape:{type:'rectangle',bounds:fromOrigin(LENS)}});
        expect(changes).toHaveBeenCalledOnce();
        const initial = map.lenses.getState();
        map.lensTool.keyboard('l',false);
        map.lensTool.keyboard('ArrowRight',true);
        map.lensTool.keyboard('+',false);
        expect(peer.lenses.getState()).toEqual(map.lenses.getState());
        expect(map.lenses.getState()).not.toEqual(initial);
        map.lensTool.keyboard('Escape',false);
        expect(peer.lenses.getState()).toEqual(initial);
        off();
        map.lenses.remove('test');
        expect(peer.lenses.list()).toEqual([]);
    });
});

describe('whole-building classification', () => {
    const roof: XY[] = [[0, 0], [6, 0], [0, 6]];
    const shifted = (dx: number): XY[] => roof.map(([x, y]) => [x + dx, y]);
    const large = 2 ** 40 + 1;
    const classify = (parts: [number, XY[]][], shape: LensShape, lensCriterion: 'contains' | 'centroid' | 'intersects') => {
        const layer = {
            components: parts.map(([autkId], i) => ({ autkId, nTriangles: i + 1 })),
            position: parts.flatMap(([, points]) => points.flatMap(([x, y]) => [x, y, 10])),
            indices: Array.from({ length: parts.length * 3 }, (_, i) => i),
            layerRenderInfo: { lensCriterion },
        };
        const mask = buildingMask(layer as unknown as Triangles3DLayer, shape, new Float32Array(layer.indices.length));
        return parts.map((_, i) => mask[i * 3]);
    };

    it('excludes a roof pierced by a hole even when all hole vertices lie on the roof boundary', () => {
        const outer = [[-1, -1], [8, -1], [8, 8], [-1, 8], [-1, -1]];
        const polygon = (...coordinates: number[][][]): LensShape => ({ type: 'polygon', geometry: { type: 'Polygon', coordinates } });
        const same = [...roof, roof[0]];
        const chord = [[0, 2], [2, 0], [3, 3], [0, 2]];
        expect(classify([[0, roof]], polygon(outer, chord), 'contains')).toEqual([1]);
        expect(classify([[0, roof]], polygon(outer, same), 'contains')).toEqual([1]);
        expect(classify([[0, roof]], polygon(same), 'contains')).toEqual([0]);
    });

    it('groups separated parts by full session ID, including zero, after filtering and reordering', () => {
        const shape: LensShape = { type: 'circle', center: [2, 2], radius: 5 };
        const parts: [number, XY[]][] = [[large, shifted(30)], [0, roof], [1, shifted(10)], [large, roof]];
        expect(classify(parts, shape, 'intersects')).toEqual([0, 0, 1, 0]);
        expect(classify(parts, shape, 'contains')).toEqual([1, 0, 1, 1]);
        expect(classify(parts, shape, 'centroid')).toEqual([1, 0, 1, 1]);
        expect(classify([parts[3], parts[1], parts[0]], shape, 'contains')).toEqual([1, 0, 1]);
    });
});

it('discards a pending hover after an occluding lens moves', async () => {
    const { map } = mapWithLens();
    const layer = { layerInfo: { id: 'behind' }, pickingRevision: 1 };
    const onHover = vi.fn();
    let version = 0;
    map.events.on(MapEvent.LENS_CHANGE, () => { version++; });
    const controller = new MapPickingController({ readPickingResults: async () => [0] } as never,
        { searchByLayerId: () => layer } as never, map.events, undefined, undefined, undefined, () => version);
    const pick = { layer, pickableLayer: layer, x: 1, y: 1, onHover } as never;
    controller.resolvePickingReadback(pick, 0);
    map.lenses.setVisible('default', false);
    await Promise.resolve();
    expect(onHover).not.toHaveBeenCalled();
    controller.resolvePickingReadback(pick, 1);
    await Promise.resolve();
    expect(onHover).toHaveBeenCalledWith(0);
});
