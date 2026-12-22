/**
 * @module RegionDrawer
 * A drawing tool over the map: polygon, rectangle and arrow.
 *
 * While a tool is active, a transparent SVG aligned to the canvas takes the pointer, turns each click into longitude
 * and latitude through `AutkMap.screenToLonLat` when it happens, and reports finished shapes as events. Scrolling
 * still zooms the map, and a shape in progress keeps its place on the ground. Clicks above the horizon of a tilted
 * view are ignored. With the tool `none`, the pointer goes back to the map's own navigation and picking.
 *
 * Redraws are strictly event-driven (pointer, wheel, camera change) rather than polling every animation frame,
 * preserving on-demand rendering. The drawer also tears itself down automatically when its `AutkMap` is destroyed.
 *
 * @example
 * const drawer = new RegionDrawer(map, mapElement, { color: () => selection.color });
 * drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => selection.addPlace({ kind: 'region', ring }));
 * drawer.events.on(RegionDrawerEvent.ARROW, ({ from, to }) => console.log('from', from, 'to', to));
 * drawer.setTool('polygon');   // click vertices; double-click, Enter or the first vertex finishes; Escape cancels
 */
import { EventEmitter, crsToLonLat, lonLatToCrs } from '@urban-toolkit/autk-core';
import type { LonLat, Ring } from '@urban-toolkit/autk-core';

import type { AutkMap } from './map';
import { MapCamera } from './map-camera';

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
    /** Stroke and fill of the shape being drawn. Called on every redraw, so it can follow a selection's color. */
    color?: () => string;
    /** Draw committed outlines below buildings on flat maps. Live previews and terrain use SVG. */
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

const NS = 'http://www.w3.org/2000/svg';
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
    private readonly _svg: SVGSVGElement;
    private readonly _host: HTMLElement;
    private _boundaries: (Boundary & { ring: Ring })[] = [];
    /** Polygon vertices, fixed on the ground when placed. */
    private _points: LonLat[] = [];
    /** The pointer, in pixels from the canvas corner. */
    private _cursor: XY | null = null;
    /** A rectangle or arrow being dragged: where it started on the ground, and the pointer. */
    private _drag: { from: LonLat; to: XY; pointerId: number } | null = null;
    /** Coalesced one-shot animation frame scheduled when the camera changes mid-shape. */
    private _frame = 0;
    private readonly _unsubscribeCamera: () => void;
    private readonly _unsubscribeDestroy: () => void;
    private readonly _onKey = (event: KeyboardEvent) => {
        if (this._isDestroyed || this._tool === 'none' || event.defaultPrevented || isEditableTarget(event.target)) return;
        if (event.key === 'Enter' && this._points.length >= 3) {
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
        this._host = host;
        this._svg = document.createElementNS(NS, 'svg');
        this._svg.setAttribute('class', 'autk-draw-overlay');
        this._svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;z-index:1;cursor:crosshair';
        host.appendChild(this._svg);
        this._svg.addEventListener('pointerdown', event => this.down(event));
        this._svg.addEventListener('pointermove', event => this.move(event));
        this._svg.addEventListener('pointerup', event => this.up(event));
        this._svg.addEventListener('pointercancel', event => this.cancelDrag(event));
        this._svg.addEventListener('lostpointercapture', event => this.cancelDrag(event));
        this._svg.addEventListener('contextmenu', event => { if (this._tool !== 'none') event.preventDefault(); });
        this._svg.addEventListener('dblclick', event => { event.preventDefault(); this.finishPolygon(); });
        // The overlay covers the canvas, so scrolling must still reach the map to zoom it.
        this._svg.addEventListener('wheel', event => {
            if (this._isDestroyed) return;
            event.preventDefault();
            this.map.canvas.dispatchEvent(new WheelEvent('wheel', {
                deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode, clientX: event.clientX, clientY: event.clientY,
                ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, bubbles: true, cancelable: true,
            }));
        }, { passive: false });
        document.addEventListener('keydown', this._onKey);
        this._unsubscribeCamera = map.camera instanceof MapCamera
            ? map.camera.addChangeListener(() => {
                if (!this._isDestroyed && (this._boundaries.length || this._points.length > 0 || this._drag !== null)) {
                    this.scheduleDraw();
                }
            })
            : (() => {});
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
            // SVG polygons close themselves. Avoid a duplicate marker at the first vertex.
            const last = vertices[vertices.length - 1];
            if (last && last[0] === vertices[0][0] && last[1] === vertices[0][1]) vertices.pop();
            return vertices.length >= 3 ? [{ ring: vertices, color, markers }] : [];
        });
        if (this.options.boundaryPlacement === 'ground') {
            this.map.setGroundBoundaries(this, this._boundaries.map(({ ring, color, markers }) => ({
                ring, color: color ?? this.options.color?.() ?? '#1f77b4', markers: markers !== false,
            })));
        }
        this.draw();
    }

    /** Switches tools, dropping any shape in progress. `none` gives the pointer back to the map. */
    setTool(tool: DrawTool): void {
        if (this._isDestroyed) return;
        this.cancel();
        this._tool = tool;
        this._svg.style.pointerEvents = tool === 'none' ? 'none' : 'all';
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
        this.cancelScheduledDraw();
        this.draw();
        return had;
    }

    /** Removes the overlay and its listeners. The drawer cannot be used afterwards. */
    destroy(): void {
        if (this._isDestroyed) return;
        this._isDestroyed = true;
        if (this.options.boundaryPlacement === 'ground') this.map.setGroundBoundaries(this, []);
        this._boundaries = [];
        this.polygonPointer = null;
        this._points = [];
        const drag = this._drag;
        this._drag = null;
        if (drag) this.releaseCapture(drag.pointerId);
        this._cursor = null;
        this.cancelScheduledDraw();
        this._unsubscribeCamera();
        this._unsubscribeDestroy();
        document.removeEventListener('keydown', this._onKey);
        this._svg.replaceChildren();
        this._svg.remove();
        this._tool = 'none';
    }

    private cancelScheduledDraw(): void {
        if (this._frame) {
            cancelAnimationFrame(this._frame);
            this._frame = 0;
        }
    }

    private scheduleDraw(): void {
        if (this._frame || this._isDestroyed) return;
        this._frame = requestAnimationFrame(() => {
            this._frame = 0;
            if (!this._isDestroyed) this.draw();
        });
    }

    private canvasOffset(): XY {
        const hostRect = typeof this._host.getBoundingClientRect === 'function'
            ? this._host.getBoundingClientRect()
            : null;
        const canvasRect = this.map.canvas.getBoundingClientRect();
        if (!hostRect) return [0, 0];
        return [canvasRect.left - hostRect.left, canvasRect.top - hostRect.top];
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
        if (typeof this._svg.hasPointerCapture === 'function' && !this._svg.hasPointerCapture(pointerId)) {
            return;
        }
        this._svg.releasePointerCapture(pointerId);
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
        this._svg.setPointerCapture(event.pointerId);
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
        this.cancelScheduledDraw();
        this.draw();
        this.events.emit(RegionDrawerEvent.REGION, { ring: closed(ring) });
        return true;
    }

    private shape(name: string, attributes: Record<string, string | number>): SVGElement {
        const element = document.createElementNS(NS, name);
        for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
        this._svg.appendChild(element);
        return element;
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

    /** Projects a geographic polyline, subdividing edges on terrain so live previews follow elevation. */
    private projectPath(lonLats: readonly LonLat[], close: boolean, shift: (p: XY) => XY): XY[] | null {
        const steps = this.map.hasTerrain ? 12 : 1;
        const projected: XY[] = [];
        const edgeCount = close ? lonLats.length : lonLats.length - 1;
        for (let i = 0; i < edgeCount; i++) {
            const a = lonLats[i];
            const b = lonLats[(i + 1) % lonLats.length];
            const end = i === edgeCount - 1 && !close ? steps : steps - 1;
            for (let s = 0; s <= end; s++) {
                const t = s / steps;
                const pt = this.screen([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
                if (!pt) return null;
                projected.push(shift(pt));
            }
        }
        return projected;
    }

    private drawVertices(vertices: XY[], stroke: string): void {
        for (const [cx, cy] of vertices) {
            this.shape('circle', { cx, cy, r: 4, fill: '#fff', stroke, 'stroke-width': 2, 'pointer-events': 'none' });
        }
    }

    private draw(): void {
        this._svg.replaceChildren();
        if (this._isDestroyed) return;
        const [ox, oy] = this.canvasOffset();
        const shift = ([x, y]: XY): XY => [x + ox, y + oy];
        const color = this.options.color?.() ?? '#1f77b4';
        const dashed = { 'stroke-width': 2, 'stroke-dasharray': '5 4' };
        const outline = { ...dashed, fill: color, 'fill-opacity': 0.15, stroke: color };
        const points = (list: XY[]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
        const ground = this.options.boundaryPlacement === 'ground' && !this.map.hasTerrain;
        for (const boundary of ground ? [] : this._boundaries) {
            const path = this.projectPath(boundary.ring, true, shift);
            if (path) {
                const stroke = boundary.color ?? color;
                const edge = { ...dashed, points: points(path), fill: 'none', 'stroke-linejoin': 'round', 'pointer-events': 'none' };
                this.shape('polygon', { ...edge, stroke: '#fff', 'stroke-width': 4, 'stroke-opacity': 0.85 });
                this.shape('polygon', { ...edge, stroke });
                if (boundary.markers === false) continue;
                // Only mark the original corners, not the samples used to follow terrain.
                const stride = path.length / boundary.ring.length;
                this.drawVertices(stride === 1 ? path : path.filter((_, i) => i % stride === 0), stroke);
            }
        }
        if (this._tool === 'polygon' && this._points.length) {
            const cursorLonLat = this._cursor ? this.lonLat(this._cursor) : null;
            const ringLonLats = cursorLonLat ? [...this._points, cursorLonLat] : this._points;
            const vertices = this._points.map(point => this.screen(point));
            if (vertices.every(vertex => vertex)) {
                const placed = (vertices as XY[]).map(shift);
                if (ringLonLats.length >= 2) {
                    const polyPts = this.projectPath(ringLonLats, ringLonLats.length >= 3, shift);
                    if (polyPts && polyPts.length >= 2) {
                        this.shape(ringLonLats.length >= 3 ? 'polygon' : 'polyline', { ...outline, points: points(polyPts) });
                    }
                }
                this.drawVertices(placed, color);
            }
        }
        if (!this._drag) return;
        const toLonLat = this.lonLat(this._drag.to);
        if (this._tool === 'rectangle') {
            const corners = toLonLat ? this.groundRectangle(this._drag.from, toLonLat) : null;
            if (!corners) return;
            const screenPoly = this.projectPath(corners, true, shift);
            if (screenPoly && screenPoly.length >= 3) {
                this.shape('polygon', { ...outline, points: points(screenPoly) });
            }
            return;
        }
        const rawFrom = this.screen(this._drag.from);
        if (!rawFrom) return;
        const arrowPts = toLonLat
            ? this.projectPath([this._drag.from, toLonLat], false, shift)
            : [shift(rawFrom), shift(this._drag.to)];
        if (!arrowPts || arrowPts.length < 2) return;
        const prev = arrowPts[arrowPts.length - 2];
        const tip = arrowPts[arrowPts.length - 1];
        const angle = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
        const head = [Math.PI - 0.45, Math.PI + 0.45].map(d => [tip[0] + 14 * Math.cos(angle + d), tip[1] + 14 * Math.sin(angle + d)] as XY);
        const line = { stroke: color, 'stroke-width': 3, fill: 'none' };
        this.shape('polyline', { ...line, points: points(arrowPts) });
        this.shape('polyline', { ...line, points: points([head[0], tip, head[1]]) });
    }
}

const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Closes a ring with a copy of its first point, so no two vertices share an array that a caller might edit in place. */
const closed = (ring: LonLat[]): Ring => [...ring, [ring[0][0], ring[0][1]]];
