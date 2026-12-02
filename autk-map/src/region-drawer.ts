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
import { EventEmitter } from '@urban-toolkit/autk-core';
import type { LonLat, Ring } from '@urban-toolkit/autk-core';

import type { AutkMap } from './map';
import { MapCamera } from './map-camera';

/** The active tool: `none` leaves the pointer to the map's own navigation and picking. */
export type DrawTool = 'none' | 'polygon' | 'rectangle' | 'arrow';

type XY = [number, number];

/** Options of a `RegionDrawer`. */
export interface RegionDrawerOptions {
    /** Stroke and fill of the shape being drawn. Called on every redraw, so it can follow a selection's color. */
    color?: () => string;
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
    readonly events = new EventEmitter<RegionDrawerEvents>();
    private _tool: DrawTool = 'none';
    private _isDestroyed = false;
    private readonly _svg: SVGSVGElement;
    private readonly _host: HTMLElement;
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
        if (this._isDestroyed || this._tool === 'none' || isEditableTarget(event.target)) return;
        if (event.key === 'Enter' && this._points.length >= 3) {
            this.finishPolygon();
        } else if (event.key === 'Escape' && (this._points.length > 0 || this._drag !== null)) {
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
                if (!this._isDestroyed && (this._points.length > 0 || this._drag !== null)) {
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
        this._points = [];
        this._drag = null;
        this._cursor = null;
        this.cancelScheduledDraw();
        this.draw();
        return had;
    }

    /** Removes the overlay and its listeners. The drawer cannot be used afterwards. */
    destroy(): void {
        if (this._isDestroyed) return;
        this._isDestroyed = true;
        this._points = [];
        this._drag = null;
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

    private down(event: PointerEvent): void {
        if (this._isDestroyed || (event.button !== undefined && event.button !== 0)) return;
        if (this._tool !== 'rectangle' && this._tool !== 'arrow') return;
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
        if (this._isDestroyed || !this._drag || this._drag.pointerId !== event.pointerId) return;
        this._drag = null;
        this.releaseCapture(event.pointerId);
        this.draw();
    }

    private up(event: PointerEvent): void {
        if (this._isDestroyed || (event.button !== undefined && event.button !== 0)) return;
        const point = this.local(event);
        if (this._tool === 'polygon') {
            const first = this._points.length >= 3 ? this.screen(this._points[0]) : null;
            if (first && distance(point, first) < CLOSE_AT) {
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
            // The rectangle is upright on the screen when it is finished.
            const corners = ([[point[0], start[1]], point, [start[0], point[1]]] as XY[]).map(corner => this.lonLat(corner));
            if (corners.every(corner => corner)) {
                this.events.emit(RegionDrawerEvent.REGION, { ring: closed([from, ...corners as LonLat[]]) });
            }
        } else {
            const to = this.lonLat(point);
            if (to) this.events.emit(RegionDrawerEvent.ARROW, { from, to });
        }
    }

    private finishPolygon(): void {
        if (this._isDestroyed || this._tool !== 'polygon' || this._points.length < 3) return;
        const ring = this._points;
        this._points = [];
        this._cursor = null;
        this.cancelScheduledDraw();
        this.draw();
        this.events.emit(RegionDrawerEvent.REGION, { ring: closed(ring) });
    }

    private shape(name: string, attributes: Record<string, string | number>): SVGElement {
        const element = document.createElementNS(NS, name);
        for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
        this._svg.appendChild(element);
        return element;
    }

    private draw(): void {
        this._svg.replaceChildren();
        if (this._isDestroyed) return;
        const [ox, oy] = this.canvasOffset();
        const shift = ([x, y]: XY): XY => [x + ox, y + oy];
        const color = this.options.color?.() ?? '#1f77b4';
        const outline = { fill: color, 'fill-opacity': 0.15, stroke: color, 'stroke-width': 2, 'stroke-dasharray': '5 4' };
        const points = (list: XY[]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
        if (this._tool === 'polygon' && this._points.length) {
            const vertices = this._points.map(point => this.screen(point));
            if (vertices.every(vertex => vertex)) {
                const placed = (vertices as XY[]).map(shift);
                this.shape('polygon', { ...outline, points: points(this._cursor ? [...placed, shift(this._cursor)] : placed) });
                for (const [cx, cy] of placed) this.shape('circle', { cx, cy, r: 4, fill: '#fff', stroke: color, 'stroke-width': 2 });
            }
        }
        if (!this._drag) return;
        const rawFrom = this.screen(this._drag.from);
        if (!rawFrom) return;
        const from = shift(rawFrom);
        const to = shift(this._drag.to);
        if (this._tool === 'rectangle') {
            this.shape('rect', {
                ...outline, x: Math.min(from[0], to[0]), y: Math.min(from[1], to[1]),
                width: Math.abs(to[0] - from[0]), height: Math.abs(to[1] - from[1]),
            });
            return;
        }
        const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
        const head = [Math.PI - 0.45, Math.PI + 0.45].map(d => [to[0] + 14 * Math.cos(angle + d), to[1] + 14 * Math.sin(angle + d)] as XY);
        const line = { stroke: color, 'stroke-width': 3, fill: 'none' };
        this.shape('polyline', { ...line, points: points([from, to]) });
        this.shape('polyline', { ...line, points: points([head[0], to, head[1]]) });
    }
}

const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Closes a ring with a copy of its first point, so no two vertices share an array that a caller might edit in place. */
const closed = (ring: LonLat[]): Ring => [...ring, [ring[0][0], ring[0][1]]];
