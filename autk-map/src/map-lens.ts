/**
 * @module MapLens
 * Manages workspace lenses and translates pointer and keyboard gestures into edits.
 */
import { crsToLonLat } from '@urban-toolkit/autk-core';
import type { LonLat } from '@urban-toolkit/autk-core';

import type { MapBounds } from './api';
import type { DrawnShape } from './drawn-shapes';
import type { AutkMap } from './map';
import { MapEvent, type CameraPhase } from './types-events';

import { covers, extent, outlines, packLens, rings, transformLens, validateShape } from './lens-geometry';
import type { LensChangeEvent, LensOptions, LensSnapshot, LensState, LensShape } from './lens-geometry';
const DEFAULT_LENS = 'default';

type XY = [x: number, y: number];

/** CSS pixels: a press this close to a side of the lens takes hold of that side. */
const REACH = 8;
/** The same for a finger. */
const TOUCH_REACH = 22;
/** A lens has the same outline on every basemap: dark, with the white halo of the map's drawn shapes. */
const LENS_COLOR = '#0f172a';
/** Cursors of a direction on the canvas, from rightward counterclockwise, an eighth of a turn apart. */
const RESIZE_CURSORS = ['ew-resize', 'nesw-resize', 'ns-resize', 'nwse-resize'] as const;

/** What a press takes hold of. */
interface Grip {
    /** The place on the ground under the pointer. */
    at: XY;
    /** For each axis, the lower side (-1), the upper one (1) or neither (0). Neither on both is the whole lens. */
    sides: XY;
    /** The least length of the sides across each axis. */
    least: XY;
    vertex?: XY;
    cursor: string;
}

export class MapLens {
    private readonly entries = new Map<string, LensState>();
    private readonly projected = new WeakMap<LensShape, LonLat[][]>();
    private readonly packed = new Map<string, { x: number; y: number; data: Float32Array<ArrayBuffer> }>();
    private readonly observers = new Set<() => void>();
    private active: string | null = null;
    private editing: LensState | null = null;
    private disposed = false;
    private attached = false;
    private held: (Grip & { from: LensState; moved: boolean }) | null = null;
    private pageCursor: string | null = null;

    constructor(private readonly map: AutkMap) {}

    readonly controls = {
        getState: (): LensSnapshot => ({
            version: 1,
            crs: this.map.workspaceCrs,
            lenses: this.controls.list(),
            active: this.active,
        }),
        subscribe: (listener: () => void) => {
            if (!this.disposed) this.observers.add(listener);
            return () => {
                this.observers.delete(listener);
            };
        },
        get: (id: string): LensState | null => structuredClone(this.entries.get(id) ?? null),
        list: (): LensState[] => structuredClone([...this.entries.values()]),
        set: (id: string, options: LensOptions) => this.place(this.validate({ ...options, id })),
        remove: (id: string) => this.remove(id),
        clear: () => {
            for (const id of [...this.entries.keys()]) this.remove(id);
        },
        setActive: (id: string | null) => this.activate(id),
        setVisible: (id: string, visible: boolean) => {
            const state = this.required(id);
            this.place({ ...state, visible });
        },
        setOrder: (ids: readonly string[]) => {
            if (ids.length !== this.entries.size || new Set(ids).size !== ids.length)
                throw new Error('Expected every lens ID once.');
            const ordered = ids.map((id) => this.required(id));
            this.entries.clear();
            for (const state of ordered) this.entries.set(state.id, state);
            this.notify();
        },
        restore: (snapshot: LensSnapshot) => {
            if (snapshot.version !== 1 || snapshot.crs !== this.map.workspaceCrs) throw new Error('Incompatible lens snapshot.');
            const states = snapshot.lenses.map((state) => this.validate(state));
            const ids = new Set(states.map((state) => state.id));
            if (ids.size !== states.length || (snapshot.active !== null && !ids.has(snapshot.active)))
                throw new Error('Invalid lens IDs in snapshot.');
            for (const id of [...this.entries.keys()]) if (!ids.has(id)) this.remove(id);
            for (const state of states) this.place(state);
            this.controls.setOrder([...ids]);
            this.activate(snapshot.active);
        },
    };

    private required(id: string): LensState {
        const state = this.entries.get(id);
        if (!state) throw new Error(`Unknown lens '${id}'.`);
        return state;
    }

    private notify() {
        this.map.requestRender();
        for (const listener of this.observers) listener();
    }

    private activate(id: string | null) {
        if (id !== null) this.required(id);
        if (this.active === id) return;
        this.finishKeyboard(false);
        this.active = id;
        this.notify();
    }

    private validate(input: LensState): LensState {
        const state = structuredClone(input);
        if (typeof state.id !== 'string' || !state.id.trim()) throw new Error('A lens needs an ID.');
        if (state.id === DEFAULT_LENS && state.shape.type !== 'rectangle')
            throw new Error('The default lens must be rectangular.');
        for (const flag of [state.visible, state.editable, state.style?.showHandles])
            if (flag !== undefined && typeof flag !== 'boolean') throw new Error('Invalid lens flag.');
        validateShape(state.shape);
        if (!this.project(state.shape)) throw new Error('The lens lies outside the workspace CRS.');
        return state;
    }

    /** The default lens retains the original rectangular interface. */
    get bounds(): MapBounds | null {
        const lens = this.entries.get(DEFAULT_LENS);
        return lens && lens.visible !== false ? extent(lens.shape) : null;
    }

    get isDragged(): boolean {
        return this.held?.moved ?? false;
    }

    localShape(id: string): LensShape | null {
        const state = this.entries.get(id);
        if (!state || state.visible === false || !this.map.layerManager.hasOrigin) return null;
        const [x, y] = this.map.layerManager.origin;
        return transformLens(state.shape, -x, -y);
    }

    get local(): MapBounds | null {
        const data = this.data(DEFAULT_LENS);
        if (!data) return null;
        const [x, y] = this.map.layerManager.origin;
        const [a, b, c, d] = this.bounds!;
        return [a - x, b - y, c - x, d - y];
    }

    data(id: string): Float32Array<ArrayBuffer> | undefined {
        const lens = this.entries.get(id);
        const manager = this.map.layerManager;
        if (!lens || lens.visible === false || !manager.hasOrigin) return;
        const [x, y] = manager.origin;
        let cached = this.packed.get(id);
        if (!cached || cached.x !== x || cached.y !== y) {
            cached = { x, y, data: packLens(lens.shape, [x, y]) };
            this.packed.set(id, cached);
        }
        return cached.data;
    }

    set(bounds: MapBounds | null): void {
        if (bounds === null) this.remove(DEFAULT_LENS);
        else this.controls.set(DEFAULT_LENS, { shape: { type: 'rectangle', bounds } });
    }

    private hit(px: number, py: number, reach: number) {
        for (const state of [...this.entries.values()].reverse()) {
            if (state.visible === false || state.editable === false) continue;
            const grip = this.gripAt(px, py, reach, state.shape);
            if (grip) return { ...grip, from: state, moved: false };
        }
        return null;
    }

    press([px, py]: XY, touch: boolean): boolean {
        this.finishKeyboard(false);
        this.held = this.hit(px, py, touch ? TOUCH_REACH : REACH);
        if (!this.held) return false;
        if (!touch && this.held.cursor === 'grab') this.showCursor('grabbing');
        this.activate(this.held.from.id);
        return true;
    }

    drag([px, py]: XY): boolean {
        const { held } = this;
        if (!held) return false;
        const { cssWidth, cssHeight } = this.map.renderer;
        const to = this.ground(Math.max(0, Math.min(cssWidth, px)), Math.max(0, Math.min(cssHeight, py)));
        if (!to) return true;
        const { from, sides, least, at } = held;
        if (!held.moved) {
            held.moved = true;
            this.emit(from.id, 'start', 'pointer');
        }
        if (this.held !== held) return true;
        const dx = to[0] - at[0],
            dy = to[1] - at[1];
        const shape = from.shape;
        let next: LensShape;
        if (held.vertex && shape.type === 'polygon') {
            const [i, j] = held.vertex;
            const copy = structuredClone(shape);
            const ring = rings(copy.geometry)[i];
            ring[j] = [ring[j][0] + dx, ring[j][1] + dy];
            if (!j) ring[ring.length - 1] = [...ring[0]];
            try {
                validateShape(copy);
            } catch {
                return true;
            }
            next = copy;
        } else if (!sides[0] && !sides[1]) next = transformLens(shape, dx, dy);
        else if (shape.type === 'circle') {
            const distance = ([x, y]: XY) => Math.hypot(x - shape.center[0], y - shape.center[1]);
            next = { ...shape, radius: Math.max(least[0], shape.radius + distance(to) - distance(at)) };
        } else {
            const bounds = extent(shape);
            for (const axis of [0, 1]) {
                const by = to[axis] - at[axis];
                if (sides[axis] === -1) bounds[axis] = Math.min(bounds[axis] + by, bounds[axis + 2] - least[axis]);
                if (sides[axis] === 1) bounds[axis + 2] = Math.max(bounds[axis + 2] + by, bounds[axis] + least[axis]);
            }
            next = { type: 'rectangle', bounds };
        }
        if (this.project(next)) this.place({ ...from, shape: next }, 'move', 'pointer');
        return true;
    }

    release(): void {
        const { held } = this;
        this.held = null;
        if (held?.cursor === 'grab' && this.pageCursor !== null) this.showCursor('grab');
        if (held?.moved) this.emit(held.from.id, 'end', 'pointer');
    }

    cancel(notify = true): void {
        const { held } = this;
        this.held = null;
        this.hover(null);
        if (held?.moved && notify) this.place(held.from, 'end', 'pointer');
        if (notify) this.finishKeyboard(true);
    }

    hover(point: XY | null): void {
        if (!this.held) this.showCursor(point && this.entries.size ? (this.hit(...point, REACH)?.cursor ?? null) : null);
    }

    hides(lens: string | boolean | undefined, px: number, py: number): boolean {
        if (!lens) return false;
        const state = this.entries.get(lens === true ? DEFAULT_LENS : lens);
        const at = this.ground(px, py);
        return !at || !state || state.visible === false || !covers(state.shape, at);
    }

    private remove(id: string) {
        if (!this.entries.delete(id)) return;
        this.map.renderer.dropMask?.(id);
        if (this.active === id) this.active = [...this.entries.keys()].pop() ?? null;
        this.changed(id, 'end', 'api');
    }

    private place(state: LensState, phase: CameraPhase = 'end', source: LensChangeEvent['source'] = 'api'): void {
        if (this.disposed) return;
        const before = this.entries.get(state.id);
        if (before && JSON.stringify(before) === JSON.stringify(state)) {
            if (phase === 'end' && source !== 'api') this.emit(state.id, phase, source);
            return;
        }
        this.entries.set(state.id, state);
        this.active ??= state.id;
        this.changed(state.id, phase, source);
    }

    private changed(id: string, phase: CameraPhase, source: LensChangeEvent['source']) {
        this.packed.delete(id);
        const state = this.entries.get(id);
        if (!state || state.visible === false || state.editable === false) {
            if (this.held?.from.id === id) this.held = null;
            if (this.editing?.id === id) this.editing = null;
            this.hover(null);
        }
        if (!state && !this.entries.size) this.map.setDrawnShapes(this, null);
        else if (this.entries.size && !this.attached) this.map.setDrawnShapes(this, () => this.shapes());
        this.attached = this.entries.size > 0;
        this.map.lensChanged(id);
        this.emit(id, phase, source);
        this.notify();
    }

    private emit(id: string, phase: CameraPhase, source: LensChangeEvent['source']) {
        if (id === DEFAULT_LENS)
            this.map.events.emit(MapEvent.LENS, { bounds: this.bounds, phase, source: source === 'keyboard' ? 'api' : source });
        this.map.events.emit(MapEvent.LENS_CHANGE, { id, lens: this.controls.get(id), phase, source });
    }

    private shapes(): DrawnShape[] {
        const result: DrawnShape[] = [];
        for (const state of this.entries.values()) {
            if (state.visible === false) continue;
            const handles = state.editable !== false && state.style?.showHandles !== false && state.id === this.active;
            for (const points of this.project(state.shape) ?? []) {
                result.push({
                    kind: 'lens',
                    points,
                    color: this.editing?.id === state.id ? '#0066cc' : (state.style?.strokeColor ?? LENS_COLOR),
                    markers: handles ? (state.shape.type === 'circle' ? 1 : points.length) : 0,
                    ground: false,
                });
            }
        }
        return result;
    }

    private project(shape: LensShape): LonLat[][] | null {
        try {
            const cached = this.projected.get(shape);
            if (cached) return cached;
            const paths = outlines(shape).map((path) => path.map(([x, y]) => crsToLonLat(this.map.workspaceCrs, x, y)));
            if (!paths.every((path) => path.every((p) => p.every(Number.isFinite)))) return null;
            this.projected.set(shape, paths);
            return paths;
        } catch {
            return null;
        }
    }

    destroy() {
        this.disposed = true;
        this.cancel(false);
        this.editing = null;
        this.entries.clear();
        this.packed.clear();
        this.observers.clear();
    }

    private finishKeyboard(cancel: boolean) {
        const start = this.editing;
        if (!start) return;
        this.editing = null;
        if (cancel) this.place(start, 'end', 'keyboard');
        else this.emit(start.id, 'end', 'keyboard');
        this.map.requestRender();
    }

    keyboard(key: string, shift: boolean): boolean {
        if (this.held || this.map.selectionTool !== 'none') return false;
        const available = [...this.entries.values()].filter((l) => l.visible !== false && l.editable !== false);
        if (!available.length) return false;
        const index = available.findIndex((l) => l.id === this.active);
        if (key === '[' || key === ']') {
            this.activate(available[(Math.max(0, index) + (key === '[' ? -1 : 1) + available.length) % available.length].id);
            return true;
        }
        const state = available[Math.max(index, 0)];
        if (key.toLowerCase() === 'l' && !this.editing) {
            this.activate(state.id);
            this.editing = state;
            this.emit(state.id, 'start', 'keyboard');
            this.map.requestRender();
            return true;
        }
        if (!this.editing) return false;
        if (['Escape', 'Enter', 'L', 'l', 'Tab'].includes(key)) {
            this.finishKeyboard(key === 'Escape');
            return key !== 'Tab';
        }
        const arrows: Record<string, XY> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        let next: LensShape;
        if (key === '+' || key === '-' || key === '=') next = transformLens(state.shape, 0, 0, key === '-' ? 1 / 1.1 : 1.1);
        else if (arrows[key]) {
            const [a, b, c, d] = extent(state.shape);
            const center = crsToLonLat(this.map.workspaceCrs, (a + c) / 2, (b + d) / 2);
            const at = this.map.lonLatToScreen(...center);
            if (!at) return true;
            const step = shift ? 30 : 5;
            const rect = this.map.canvas.getBoundingClientRect();
            const x = (at[0] * this.map.renderer.cssWidth) / rect.width,
                y = (at[1] * this.map.renderer.cssHeight) / rect.height;
            const start = this.ground(x, y);
            const end = this.ground(x + step * arrows[key][0], y + step * arrows[key][1]);
            if (!start || !end) return true;
            next = transformLens(state.shape, end[0] - start[0], end[1] - start[1]);
        } else return false;
        const [a, b, c, d] = extent(next);
        if (a < c && b < d && this.project(next)) this.place({ ...state, shape: next }, 'move', 'keyboard');
        return true;
    }

    /** The place on the ground under a point of the canvas, or `null` above the horizon. */
    private ground(px: number, py: number): XY | null {
        const { cssWidth, cssHeight } = this.map.renderer;
        const at = this.map.groundAt(px / cssWidth, 1 - py / cssHeight);
        if (!at) return null;
        const [x, y] = this.map.layerManager.origin;
        return [at[0] + x, at[1] + y];
    }

    private gripAt(px: number, py: number, reach: number, shape: LensShape): Grip | null {
        const bounds = extent(shape);
        const at = this.ground(px, py);
        // The ground that the reach covers, rightward and upward on the canvas.
        const right = this.ground(px + reach, py),
            up = this.ground(px, py - reach);
        if (!at || !right || !up) return null;
        const across: XY = [right[0] - at[0], right[1] - at[1]];
        const along: XY = [up[0] - at[0], up[1] - at[1]];

        const sides: XY = [0, 0],
            least: XY = [0, 0];
        if (shape.type !== 'rectangle') {
            const tolerance = Math.max(Math.hypot(...across), Math.hypot(...along));
            if (shape.type === 'circle') {
                const distance = Math.hypot(at[0] - shape.center[0], at[1] - shape.center[1]);
                if (distance > shape.radius + tolerance) return null;
                if (distance >= Math.max(shape.radius / 3, shape.radius - tolerance))
                    return { at, sides: [1, 0], least: [Math.min(tolerance, shape.radius), 0], cursor: 'ew-resize' };
            } else {
                for (const [i, ring] of rings(shape.geometry).entries()) {
                    const j = ring.findIndex(([x, y]) => Math.hypot(at[0] - x, at[1] - y) <= tolerance);
                    if (j >= 0) return { at, sides, least, vertex: [i, j], cursor: 'crosshair' };
                }
                if (!covers(shape, at)) return null;
            }
        } else
            for (const axis of [0, 1]) {
                const covered = Math.max(Math.abs(across[axis]), Math.abs(along[axis]));
                const length = bounds[axis + 2] - bounds[axis];
                const fromLow = at[axis] - bounds[axis],
                    fromHigh = bounds[axis + 2] - at[axis];
                if (fromLow < -covered || fromHigh < -covered) return null;
                // The middle third always moves the lens, however small it looks.
                const inner = Math.min(covered, length / 3);
                if (Math.min(fromLow, fromHigh) <= inner) sides[axis] = fromLow <= fromHigh ? -1 : 1;
                least[axis] = Math.min(covered, length);
            }
        if (sides[0] === 0 && sides[1] === 0) {
            // With no side in view, nobody could pan out of the lens.
            const { cssWidth, cssHeight } = this.map.renderer;
            const view = [
                [0, 0],
                [cssWidth, 0],
                [0, cssHeight],
                [cssWidth, cssHeight],
            ].map(([x, y]) => this.ground(x, y));
            return view.every((corner) => corner && covers(shape, corner)) ? null : { at, sides, least, cursor: 'grab' };
        }
        return { at, sides, least, cursor: resizeCursor(sides, across, along) };
    }

    private showCursor(cursor: string | null): void {
        const { style } = this.map.canvas;
        if (cursor !== null) {
            this.pageCursor ??= style.cursor;
            style.cursor = cursor;
        } else if (this.pageCursor !== null) {
            style.cursor = this.pageCursor;
            this.pageCursor = null;
        }
    }
}

/** The cursor of the canvas direction that moves a side outward, given the ground that a step rightward and one upward cover. */
function resizeCursor([x, y]: XY, across: XY, along: XY): string {
    const turn = Math.sign(across[0] * along[1] - across[1] * along[0]);
    const angle = Math.atan2(turn * (across[0] * y - across[1] * x), turn * (x * along[1] - y * along[0]));
    return RESIZE_CURSORS[(Math.round(angle / (Math.PI / 4)) + 4) % 4];
}
