/**
 * @module RegionDrawer
 * A drawing tool over the map: polygon, rectangle and arrow.
 *
 * While a tool is active, an empty element over the canvas takes the pointer, turns each click into longitude and
 * latitude through `AutkMap.screenToLonLat` when it happens, and reports finished shapes as events. Scrolling still
 * zooms the map, and a shape in progress keeps its place on the ground. Clicks above the horizon of a tilted view are
 * ignored. With the tool `none`, the pointer goes back to the map's own navigation and picking.
 *
 * The map paints the shapes in its own canvas. The drawer only asks for a frame when the pointer or the tool changes
 * them, which preserves on-demand rendering. It also tears itself down when its `AutkMap` is destroyed.
 *
 * @example
 * const drawer = new RegionDrawer(map, mapElement, { color: () => selection.color });
 * drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => selection.addPlace({ kind: 'region', ring }));
 * drawer.events.on(RegionDrawerEvent.ARROW, ({ from, to }) => console.log('from', from, 'to', to));
 * drawer.setTool('polygon');   // click vertices; double-click, Enter or the first vertex finishes; Escape cancels
 */
import { EventEmitter, crsToLonLat, lonLatToCrs } from '@urban-toolkit/autk-core';
import type { LonLat, Ring } from '@urban-toolkit/autk-core';

import type { DrawnShape } from './drawn-shapes';
import type { AutkMap } from './map';
import { resolveDrawingColor } from './map-style';

/** The active tool: `none` leaves the pointer to the map's own navigation and picking. */
export type DrawTool = 'none' | 'polygon' | 'rectangle' | 'arrow';

type XY = [number, number];

interface Boundary {
    ring: readonly (readonly [number, number])[];
    color?: string;
    /** Set to false for detailed reference outlines. Defaults to true. */
    markers?: boolean;
}

/** Options of a `RegionDrawer`. */
export interface RegionDrawerOptions {
    /** Stroke and fill of the shape being drawn, as a CSS color. Called on every redraw, so it can follow a selection's color. */
    color?: () => string;
    /** Draw committed outlines below buildings on flat maps. Live previews and terrain maps draw over everything. */
    boundaryPlacement?: 'overlay' | 'ground';
}

/** Event names emitted by {@link RegionDrawer}. */
export enum RegionDrawerEvent {
    /** A polygon or rectangle: a closed ring of `[longitude, latitude]` (the last point equals the first). */
    REGION = 'region',
    /** An arrow: where it starts and where it ends, as `[longitude, latitude]`. */
    ARROW = 'arrow',
}

/** Events of a `RegionDrawer`. */
export interface RegionDrawerEvents extends Record<string, unknown> {
    /** A polygon or rectangle: a closed ring of `[longitude, latitude]` (the last point equals the first). */
    [RegionDrawerEvent.REGION]: { ring: Ring };
    /** An arrow: where it starts and where it ends, as `[longitude, latitude]`. */
    [RegionDrawerEvent.ARROW]: { from: LonLat; to: LonLat };
}

/** Pixels: shorter drags are clicks. */
const MIN_DRAG = 8;
/** Pixels: clicking this close to the first vertex closes the polygon. */
const CLOSE_AT = 10;
/** Pixels: the second click of a double-click lands this close to the last vertex and adds none. */
const SAME_POINT = 4;

function isEditableTarget(target: EventTarget | null): boolean {
    if (!target || typeof target !== 'object') return false;
    const el = target as { tagName?: string; isContentEditable?: boolean };
    if (el.isContentEditable) return true;
    const tag = el.tagName?.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export class RegionDrawer {
    /** The shapes the drawer reports. */
    readonly events: EventEmitter<RegionDrawerEvents> = new EventEmitter();
    private _tool: DrawTool = 'none';
    private _isDestroyed = false;
    /** Takes the pointer while a tool is active. Nothing is drawn in it. */
    private readonly _surface: HTMLElement;
    private _boundaries: (Boundary & { ring: Ring })[] = [];
    /** Polygon vertices, fixed on the ground when placed. */
    private _points: LonLat[] = [];
    /** The pointer, in pixels from the canvas corner. */
    private _cursor: XY | null = null;
    /** A rectangle or arrow being dragged: where it started on the ground, and the pointer. */
    private _drag: { from: LonLat; to: XY; pointerId: number } | null = null;
    private readonly _unsubscribeDestroy: () => void;
    private readonly _onKey = (event: KeyboardEvent) => {
        if (this._isDestroyed || this._tool === 'none' || event.defaultPrevented || isEditableTarget(event.target)) return;
        if (event.key === 'Enter' && this._points.length >= 3) {
            // Let the browser activate the focused control, especially Cancel.
            if ((event.target as Element | null)?.closest?.('button, a[href], [role="button"]')) return;
            event.preventDefault();
            this.finishPolygon();
        } else if (event.key === 'Escape' && (this._points.length > 0 || this._drag !== null)) {
            event.preventDefault();
            this.cancel();
        }
    };

    /**
     * @param map - The map to draw over.
     * @param host - The positioned element that holds the map's canvas (e.g. `position: relative`).
     * @param options - Drawing options.
     */
    constructor(private readonly map: AutkMap, host: HTMLElement, private readonly options: RegionDrawerOptions = {}) {
        this._surface = document.createElement('div');
        this._surface.className = 'autk-draw-overlay';
        this._surface.style.cssText = 'position:absolute;inset:0;pointer-events:none;touch-action:none;z-index:1;cursor:crosshair';
        host.appendChild(this._surface);
        this._surface.addEventListener('pointerdown', event => this.down(event));
        this._surface.addEventListener('pointermove', event => this.move(event));
        this._surface.addEventListener('pointerup', event => this.up(event));
        this._surface.addEventListener('pointercancel', event => this.cancelDrag(event));
        this._surface.addEventListener('lostpointercapture', event => this.cancelDrag(event));
        this._surface.addEventListener('contextmenu', event => { if (this._tool !== 'none') event.preventDefault(); });
        this._surface.addEventListener('dblclick', event => { event.preventDefault(); this.finishPolygon(); });
        // The overlay covers the canvas, so scrolling must still reach the map to zoom it.
        this._surface.addEventListener('wheel', event => {
            if (this._isDestroyed) return;
            event.preventDefault();
            this.map.canvas.dispatchEvent(new WheelEvent('wheel', {
                deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode, clientX: event.clientX, clientY: event.clientY,
                ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, bubbles: true, cancelable: true,
            }));
        }, { passive: false });
        document.addEventListener('keydown', this._onKey);
        map.setDrawnShapes(this, () => this.shapes());
        this._unsubscribeDestroy = map.onDestroy?.(() => this.destroy()) ?? (() => {});
    }

    /** The active tool. */
    get tool(): DrawTool {
        return this._tool;
    }

    /**
     * Show a noninteractive dashed outline and vertex markers for a WGS84 polygon.
     * The outline follows the camera and survives cancellation and tool changes. Pass null to clear it.
     * @example
     * drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => drawer.setBoundary(ring));
     */
    setBoundary(ring: readonly (readonly [number, number])[] | null, color?: string): void {
        this.setBoundaries(ring ? [{ ring, color }] : []);
    }

    /** Display several persistent WGS84 outlines alongside a drawing in progress. */
    setBoundaries(boundaries: readonly Boundary[]): void {
        if (this._isDestroyed) return;
        this._boundaries = boundaries.flatMap(({ ring, color, markers }) => {
            const vertices: Ring = ring.map(([lon, lat]) => [lon, lat]);
            // Outlines close themselves. Avoid a duplicate marker at the first vertex.
            const last = vertices[vertices.length - 1];
            if (last && last[0] === vertices[0][0] && last[1] === vertices[0][1]) vertices.pop();
            return vertices.length >= 3 ? [{ ring: vertices, color, markers }] : [];
        });
        this.draw();
    }

    /** Switches tools, dropping any shape in progress. `none` gives the pointer back to the map. */
    setTool(tool: DrawTool): void {
        if (this._isDestroyed) return;
        this.cancel();
        this._tool = tool;
        this._surface.style.pointerEvents = tool === 'none' ? 'none' : 'auto';
    }

    /** Drops the shape in progress. Returns whether there was one. */
    cancel(): boolean {
        if (this._isDestroyed) return false;
        const had = this._points.length > 0 || this._drag !== null;
        this.polygonPointer = null;
        this._points = [];
        const drag = this._drag;
        this._drag = null;
        if (drag) this.releaseCapture(drag.pointerId);
        this._cursor = null;
        this.draw();
        return had;
    }

    /** Removes the overlay and its listeners. The drawer cannot be used afterwards. */
    destroy(): void {
        if (this._isDestroyed) return;
        this._isDestroyed = true;
        this.map.setDrawnShapes(this, null);
        this._boundaries = [];
        this.polygonPointer = null;
        this._points = [];
        const drag = this._drag;
        this._drag = null;
        if (drag) this.releaseCapture(drag.pointerId);
        this._cursor = null;
        this._unsubscribeDestroy();
        document.removeEventListener('keydown', this._onKey);
        this._surface.remove();
        this._tool = 'none';
    }

    private local(event: PointerEvent): XY {
        const rect = this.map.canvas.getBoundingClientRect();
        return [event.clientX - rect.left, event.clientY - rect.top];
    }

    private lonLat([px, py]: XY): LonLat | null {
        return this.map.screenToLonLat(px, py);
    }

    /** Where a ground point is on the canvas now, or null behind the camera. */
    private screen([lon, lat]: LonLat): XY | null {
        return this.map.lonLatToScreen(lon, lat);
    }

    private releaseCapture(pointerId: number): void {
        if (typeof this._surface.hasPointerCapture === 'function' && !this._surface.hasPointerCapture(pointerId)) {
            return;
        }
        this._surface.releasePointerCapture(pointerId);
    }

    private polygonPointer: number | null = null;

    private down(event: PointerEvent): void {
        if (this._isDestroyed || (event.button !== undefined && event.button !== 0)) return;
        if (event.pointerType === 'touch' && this._tool === 'polygon') {
            if (event.isPrimary === false || this.polygonPointer !== null) {
                this.polygonPointer = null;
                return;
            }
            this.polygonPointer = event.pointerId;
            return;
        }
        if (this._drag || (this._tool !== 'rectangle' && this._tool !== 'arrow')) return;
        const point = this.local(event);
        const from = this.lonLat(point);
        if (!from) return;
        this._surface.setPointerCapture(event.pointerId);
        this._drag = { from, to: point, pointerId: event.pointerId };
        this.draw();
    }

    private move(event: PointerEvent): void {
        if (this._isDestroyed) return;
        const point = this.local(event);
        this._cursor = point;
        if (this._drag && this._drag.pointerId === event.pointerId) {
            this._drag.to = point;
        }
        if (this._drag || this._points.length) this.draw();
    }

    private cancelDrag(event: PointerEvent): void {
        if (event.pointerId === this.polygonPointer) this.polygonPointer = null;
        if (this._isDestroyed || !this._drag || this._drag.pointerId !== event.pointerId) return;
        this._drag = null;
        this.releaseCapture(event.pointerId);
        this.draw();
    }

    private up(event: PointerEvent): void {
        if (this._isDestroyed || (event.button !== undefined && event.button !== 0)) return;
        const point = this.local(event);
        if (this._tool === 'polygon') {
            if (event.pointerType === 'touch') {
                if (event.pointerId !== this.polygonPointer) return;
                this.polygonPointer = null;
            }
            const first = this._points.length >= 3 ? this.screen(this._points[0]) : null;
            if (first && distance(point, first) < (event.pointerType === 'touch' ? 22 : CLOSE_AT)) {
                this.finishPolygon();
                return;
            }
            const last = this._points.length ? this.screen(this._points[this._points.length - 1]) : null;
            const here = this.lonLat(point);
            if (here && (!last || distance(point, last) > SAME_POINT)) this._points.push(here);
            this.draw();
            return;
        }
        if (!this._drag || this._drag.pointerId !== event.pointerId) return;
        const start = this.screen(this._drag.from);
        const from = this._drag.from;
        this._drag = null;
        this.releaseCapture(event.pointerId);
        this.draw();
        if (!start || distance(start, point) < MIN_DRAG) return;
        if (this._tool === 'rectangle') {
            const to = this.lonLat(point);
            const corners = to ? this.groundRectangle(from, to) : null;
            if (corners) {
                this.events.emit(RegionDrawerEvent.REGION, { ring: closed(corners) });
            }
        } else {
            const to = this.lonLat(point);
            if (to) this.events.emit(RegionDrawerEvent.ARROW, { from, to });
        }
    }

    /** Emit the same closed WGS84 ring as Enter or closing the first vertex. */
    finishPolygon(): boolean {
        if (this._isDestroyed || this._tool !== 'polygon' || this._points.length < 3) return false;
        const ring = this._points;
        this._points = [];
        this._cursor = null;
        this.draw();
        this.events.emit(RegionDrawerEvent.REGION, { ring: closed(ring) });
        return true;
    }

    /**
     * Builds the four ground-plane corners of a rectangle from `from` to `to`, aligned to the
     * camera's horizontal ground-plane right and forward axes so rectangles stay truly rectangular
     * on the ground and project in perspective when the map is tilted or rotated.
     */
    private groundRectangle(from: LonLat, to: LonLat): [LonLat, LonLat, LonLat, LonLat] | null {
        const crs = this.map.workspaceCrs;
        let a: [number, number], b: [number, number];
        try {
            a = lonLatToCrs(crs, from[0], from[1]);
            b = lonLatToCrs(crs, to[0], to[1]);
        } catch {
            return null;
        }
        const [rx, ry] = this.groundRightAxis();
        const fx = -ry;
        const fy = rx;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const u = dx * rx + dy * ry;
        const v = dx * fx + dy * fy;
        if (Math.abs(u) <= 1e-6 || Math.abs(v) <= 1e-6) return null;

        const c1xy: [number, number] = [a[0] + u * rx, a[1] + u * ry];
        const c3xy: [number, number] = [a[0] + v * fx, a[1] + v * fy];
        try {
            const c1 = crsToLonLat(crs, c1xy[0], c1xy[1]);
            const c3 = crsToLonLat(crs, c3xy[0], c3xy[1]);
            if (!c1.every(Number.isFinite) || !c3.every(Number.isFinite)) return null;
            return [
                [from[0], from[1]],
                c1,
                [to[0], to[1]],
                c3,
            ];
        } catch {
            return null;
        }
    }

    /** Normalized horizontal XY screen-right unit vector derived from the active camera orientation. */
    private groundRightAxis(): [number, number] {
        const eye = this.map.camera.getEye();
        const lookAt = this.map.camera.getLookAt();
        const up = this.map.camera.getUp();
        const fx = lookAt[0] - eye[0];
        const fy = lookAt[1] - eye[1];
        const fz = lookAt[2] - eye[2];
        const rx = fy * up[2] - fz * up[1];
        const ry = fz * up[0] - fx * up[2];
        const len = Math.hypot(rx, ry);
        return len > 1e-9 ? [rx / len, ry / len] : [1, 0];
    }

    /** A CSS color, the option's by default, with the value that a variable has on this page. */
    private color(css = this.options.color?.() ?? '#1f77b4'): string {
        return resolveDrawingColor(css, this._surface.parentElement);
    }

    /** Asks the map for a frame, which draws the shapes as they are then. */
    private draw(): void {
        this.map.requestRender();
    }

    /** The outlines and the shape in progress, whose last point is the place on the ground under the pointer. */
    private shapes(): DrawnShape[] {
        const shapes: DrawnShape[] = this._boundaries.map(boundary => ({
            kind: 'boundary',
            points: boundary.ring,
            color: this.color(boundary.color),
            markers: boundary.markers === false ? 0 : boundary.ring.length,
            ground: this.options.boundaryPlacement === 'ground',
        }));
        if (this._tool === 'polygon' && this._points.length) {
            const cursor = this._cursor && this.lonLat(this._cursor);
            const points = cursor ? [...this._points, cursor] : this._points;
            shapes.push({ kind: 'area', points, color: this.color(), markers: this._points.length, ground: false });
        }
        const from = this._drag?.from;
        const to = this._drag && this.lonLat(this._drag.to);
        if (!from || !to) return shapes;
        if (this._tool === 'arrow') {
            shapes.push({ kind: 'arrow', points: [from, to], color: this.color(), markers: 0, ground: false });
        } else {
            const corners = this.groundRectangle(from, to);
            if (corners) shapes.push({ kind: 'area', points: corners, color: this.color(), markers: 0, ground: false });
        }
        return shapes;
    }
}

const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Closes a ring with a copy of its first point, so no two vertices share an array that a caller might edit in place. */
const closed = (ring: LonLat[]): Ring => [...ring, [ring[0][0], ring[0][1]]];
