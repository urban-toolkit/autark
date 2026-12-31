/**
 * @module MapLens
 * A rectangle on the ground that people drag, and that the layers marked `isLens` are drawn in.
 *
 * The lens belongs to the ground, in workspace units, so it keeps its place as the view zooms, turns and tilts. The
 * fragment shaders of those layers cut them to it, so moving it uploads one rectangle and computes nothing again. What
 * a press takes hold of is found on the ground as well, which needs no other rule for a turned view or for terrain.
 */
import { crsToLonLat } from '@urban-toolkit/autk-core';
import type { LonLat } from '@urban-toolkit/autk-core';

import type { MapBounds } from './api';
import type { DrawnShape } from './drawn-shapes';
import type { AutkMap } from './map';
import { MapEvent, type CameraPhase } from './types-events';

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
    cursor: string;
}

export class MapLens {
    private _bounds: MapBounds | null = null;
    private corners: LonLat[] = [];
    /** A press on the lens, with the lens as it was then: every move counts from there. */
    private held: (Grip & { from: MapBounds; moved: boolean }) | null = null;
    /** The cursor of the page while the lens shows its own. */
    private pageCursor: string | null = null;

    constructor(private readonly map: AutkMap) {}

    /** Where the lens is, as `[minX, minY, maxX, maxY]` in workspace units. */
    get bounds(): MapBounds | null {
        return this._bounds && [...this._bounds];
    }

    /** Whether the press in progress has moved the lens. */
    get isDragged(): boolean {
        return this.held?.moved ?? false;
    }

    /** The lens from the map's origin, as the shaders read it, or `null` before the map has one. */
    get local(): MapBounds | null {
        const { layerManager } = this.map;
        if (!this._bounds || !layerManager.hasOrigin) return null;
        const [minX, minY, maxX, maxY] = this._bounds, [x, y] = layerManager.origin;
        return [minX - x, minY - y, maxX - x, maxY - y];
    }

    /** Puts the lens on the map, moves it, or takes it away. */
    set(bounds: MapBounds | null): void {
        if (bounds && !(bounds.length === 4 && bounds[0] < bounds[2] && bounds[1] < bounds[3])) {
            throw new Error('A lens needs bounds [minX, minY, maxX, maxY], with minX < maxX and minY < maxY.');
        }
        if (!this.place(bounds)) throw new Error('The lens lies outside the workspace CRS.');
    }

    /** Takes hold of the lens where it is pressed. Returns whether there is anything to hold. */
    press([px, py]: XY, touch: boolean): boolean {
        const grip = this.gripAt(px, py, touch ? TOUCH_REACH : REACH);
        this.held = grip && { ...grip, from: this._bounds!, moved: false };
        if (!touch && grip?.cursor === 'grab') this.showCursor('grabbing');
        return grip !== null;
    }

    /** Moves what the press took hold of to the pointer. Returns whether the pointer moves the lens and not the map. */
    drag([px, py]: XY): boolean {
        const { held } = this;
        if (!held) return false;
        // What is held stays on the canvas, or it could not be taken hold of again.
        const { cssWidth, cssHeight } = this.map.renderer;
        const to = this.ground(Math.max(0, Math.min(cssWidth, px)), Math.max(0, Math.min(cssHeight, py)));
        if (!to) return true;
        if (!held.moved) {
            held.moved = true;
            this.emit('start', 'pointer');
        }
        const next: MapBounds = [...held.from];
        for (const axis of [0, 1]) {
            const by = to[axis] - held.at[axis];
            const side = held.sides[axis];
            const isWhole = held.sides[0] === 0 && held.sides[1] === 0;
            if (isWhole || side === -1) next[axis] += by;
            if (isWhole || side === 1) next[axis + 2] += by;
            if (side === -1) next[axis] = Math.min(next[axis], next[axis + 2] - held.least[axis]);
            if (side === 1) next[axis + 2] = Math.max(next[axis + 2], next[axis] + held.least[axis]);
        }
        // A listener of the start can have taken the lens away.
        if (this.held === held) this.place(next, 'move', 'pointer');
        return true;
    }

    /** Lets go of the lens where it is. */
    release(): void {
        const { held } = this;
        this.held = null;
        if (held?.cursor === 'grab' && this.pageCursor !== null) this.showCursor('grab');
        if (held?.moved) this.emit('end', 'pointer');
    }

    /** Puts the lens back where the press found it. */
    cancel(notify = true): void {
        const { held } = this;
        this.held = null;
        this.hover(null);
        if (!held?.moved || !notify) return;
        this.place(held.from, 'end', 'pointer');
    }

    /** Shows on the cursor what a press here would take hold of. */
    hover(point: XY | null): void {
        if (this.held) return;
        this.showCursor(point && this._bounds ? this.gripAt(...point, REACH)?.cursor ?? null : null);
    }

    /** Whether a layer is not drawn at a point of the canvas, in CSS pixels, because the lens leaves it out there. */
    hides(isLens: boolean | undefined, px: number, py: number): boolean {
        if (!isLens) return false;
        const at = this.ground(px, py);
        return !at || !this.holds(at);
    }

    private place(bounds: MapBounds | null, phase: CameraPhase = 'end', source: 'pointer' | 'api' = 'api'): boolean {
        const corners = bounds ? this.cornersOf(bounds) : [];
        if (!corners) return false;
        const before = this._bounds;
        // Two maps that follow each other settle here.
        if (bounds === before || (bounds && before?.every((value, i) => value === bounds[i]))) {
            if (phase === 'end' && source === 'pointer') this.emit(phase, source);
            return true;
        }
        this._bounds = bounds && [...bounds];
        this.corners = corners;
        if (!bounds) {
            this.held = null;
            this.hover(null);
        }
        if (bounds && before) this.map.requestRender();
        else this.map.setDrawnShapes(this, bounds && (() => this.shapes()));
        this.emit(phase, source);
        return true;
    }

    private emit(phase: CameraPhase, source: 'pointer' | 'api'): void {
        this.map.events.emit(MapEvent.LENS, { bounds: this.bounds, phase, source });
    }

    private shapes(): DrawnShape[] {
        return [{ kind: 'lens', points: this.corners, color: LENS_COLOR, markers: 4, ground: false }];
    }

    /** The corners in longitude and latitude, from the lower left one counterclockwise, or `null` outside the workspace CRS. */
    private cornersOf([minX, minY, maxX, maxY]: MapBounds): LonLat[] | null {
        try {
            const corners = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]
                .map(([x, y]): LonLat => crsToLonLat(this.map.workspaceCrs, x, y));
            return corners.every(corner => corner.every(Number.isFinite)) ? corners : null;
        } catch {
            return null;
        }
    }

    /** The place on the ground under a point of the canvas, or `null` above the horizon. */
    private ground(px: number, py: number): XY | null {
        const { cssWidth, cssHeight } = this.map.renderer;
        const at = this.map.groundAt(px / cssWidth, 1 - py / cssHeight);
        if (!at) return null;
        const [x, y] = this.map.layerManager.origin;
        return [at[0] + x, at[1] + y];
    }

    private holds([x, y]: XY): boolean {
        const [minX, minY, maxX, maxY] = this._bounds ?? [1, 1, -1, -1];
        return x >= minX && x <= maxX && y >= minY && y <= maxY;
    }

    private gripAt(px: number, py: number, reach: number): Grip | null {
        const bounds = this._bounds;
        if (!bounds) return null;
        const at = this.ground(px, py);
        // The ground that the reach covers, rightward and upward on the canvas.
        const right = this.ground(px + reach, py), up = this.ground(px, py - reach);
        if (!at || !right || !up) return null;
        const across: XY = [right[0] - at[0], right[1] - at[1]];
        const along: XY = [up[0] - at[0], up[1] - at[1]];

        const sides: XY = [0, 0], least: XY = [0, 0];
        for (const axis of [0, 1]) {
            const covered = Math.max(Math.abs(across[axis]), Math.abs(along[axis]));
            const length = bounds[axis + 2] - bounds[axis];
            const fromLow = at[axis] - bounds[axis], fromHigh = bounds[axis + 2] - at[axis];
            if (fromLow < -covered || fromHigh < -covered) return null;
            // The middle third always moves the lens, however small it looks.
            const inner = Math.min(covered, length / 3);
            if (Math.min(fromLow, fromHigh) <= inner) sides[axis] = fromLow <= fromHigh ? -1 : 1;
            least[axis] = Math.min(covered, length);
        }
        if (sides[0] === 0 && sides[1] === 0) {
            // With no side in view, nobody could pan out of the lens.
            const { cssWidth, cssHeight } = this.map.renderer;
            const view = [[0, 0], [cssWidth, 0], [0, cssHeight], [cssWidth, cssHeight]].map(([x, y]) => this.ground(x, y));
            return view.every(corner => corner && this.holds(corner)) ? null : { at, sides, least, cursor: 'grab' };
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
