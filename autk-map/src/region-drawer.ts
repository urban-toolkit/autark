/**
 * @module RegionDrawer
 * A drawing tool over the map: polygon, rectangle and arrow.
 *
 * While a tool is active, a transparent SVG above the canvas takes the pointer, turns each click into longitude
 * and latitude through `AutkMap.screenToLonLat` when it happens, and reports finished shapes as events. Scrolling
 * still zooms the map, and a shape in progress keeps its place on the ground. Clicks above the horizon of a tilted
 * view are ignored. With the tool `none`, the pointer goes back to the map's own navigation and picking.
 *
 * The drawer knows nothing about what the shapes are for: a page can add them to a `NamedSelection` from
 * `autk-core`, show them as a layer, or use them any other way. Shapes in progress disappear when finished.
 *
 * @example
 * const drawer = new RegionDrawer(map, mapElement, { color: () => selection.color });
 * drawer.events.on('region', ({ ring }) => selection.addPlace({ kind: 'region', ring }));
 * drawer.events.on('arrow', ({ from, to }) => console.log('from', from, 'to', to));
 * drawer.setTool('polygon');   // click vertices; double-click, Enter or the first vertex finishes; Escape cancels
 */
import { EventEmitter } from '@urban-toolkit/autk-core';

import type { AutkMap } from './map';

/** The active tool: `none` leaves the pointer to the map's own navigation and picking. */
export type DrawTool = 'none' | 'polygon' | 'rectangle' | 'arrow';

type LonLat = [number, number];
type XY = [number, number];

/** Options of a `RegionDrawer`. */
export interface RegionDrawerOptions {
    /** Stroke and fill of the shape being drawn. Called on every redraw, so it can follow a selection's color. */
    color?: () => string;
}

/** Events of a `RegionDrawer`. */
export interface RegionDrawerEvents extends Record<string, unknown> {
    /** A polygon or rectangle: a closed ring of `[longitude, latitude]` (the last point equals the first). */
    region: { ring: LonLat[] };
    /** An arrow: where it starts and where it ends, as `[longitude, latitude]`. */
    arrow: { from: LonLat; to: LonLat };
}

const NS = 'http://www.w3.org/2000/svg';
/** Pixels: shorter drags are clicks. */
const MIN_DRAG = 8;
/** Pixels: clicking this close to the first vertex closes the polygon. */
const CLOSE_AT = 10;
/** Pixels: the second click of a double-click lands this close to the last vertex and adds none. */
const SAME_POINT = 4;

export class RegionDrawer {
    /** The shapes the drawer reports. */
    readonly events = new EventEmitter<RegionDrawerEvents>();
    private _tool: DrawTool = 'none';
    private readonly _svg: SVGSVGElement;
    /** Polygon vertices, fixed on the ground when placed. */
    private _points: LonLat[] = [];
    /** The pointer, in pixels from the canvas corner. */
    private _cursor: XY | null = null;
    /** A rectangle or arrow being dragged: where it started on the ground, and the pointer. */
    private _drag: { from: LonLat; to: XY } | null = null;
    /** The animation frame that redraws a shape in progress while the view moves. */
    private _frame = 0;
    private readonly _onKey = (event: KeyboardEvent) => {
        if (this._tool === 'none') return;
        if (event.key === 'Enter') this.finishPolygon();
        else if (event.key === 'Escape') this.cancel();
    };

    /**
     * @param map - The map to draw over.
     * @param host - The element that holds the map's canvas, positioned (e.g. `position: relative`) so the overlay
     *   covers the canvas.
     * @param options - Drawing options.
     */
    constructor(private readonly map: AutkMap, host: HTMLElement, private readonly options: RegionDrawerOptions = {}) {
        this._svg = document.createElementNS(NS, 'svg');
        this._svg.setAttribute('class', 'autk-draw-overlay');
        this._svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;z-index:1;cursor:crosshair';
        host.appendChild(this._svg);
        this._svg.addEventListener('pointerdown', event => this.down(event));
        this._svg.addEventListener('pointermove', event => this.move(event));
        this._svg.addEventListener('pointerup', event => this.up(event));
        this._svg.addEventListener('dblclick', event => { event.preventDefault(); this.finishPolygon(); });
        // The overlay covers the canvas, so scrolling must still reach the map to zoom it.
        this._svg.addEventListener('wheel', event => {
            event.preventDefault();
            this.map.canvas.dispatchEvent(new WheelEvent('wheel', {
                deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode, clientX: event.clientX, clientY: event.clientY,
                ctrlKey: event.ctrlKey, shiftKey: event.shiftKey, bubbles: true, cancelable: true,
            }));
        }, { passive: false });
        document.addEventListener('keydown', this._onKey);
    }

    /** The active tool. */
    get tool(): DrawTool {
        return this._tool;
    }

    /** Switches tools, dropping any shape in progress. `none` gives the pointer back to the map. */
    setTool(tool: DrawTool): void {
        this.cancel();
        this._tool = tool;
        this._svg.style.pointerEvents = tool === 'none' ? 'none' : 'all';
    }

    /** Drops the shape in progress. Returns whether there was one. */
    cancel(): boolean {
        const had = this._points.length > 0 || this._drag !== null;
        this._points = [];
        this._drag = null;
        this._cursor = null;
        this.draw();
        return had;
    }

    /** Removes the overlay and its listeners. The drawer cannot be used afterwards. */
    destroy(): void {
        this.cancel();
        document.removeEventListener('keydown', this._onKey);
        this._svg.remove();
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

    private down(event: PointerEvent): void {
        if (this._tool !== 'rectangle' && this._tool !== 'arrow') return;
        const point = this.local(event);
        const from = this.lonLat(point);
        if (!from) return;
        this._svg.setPointerCapture(event.pointerId);
        this._drag = { from, to: point };
        this.draw();
    }

    private move(event: PointerEvent): void {
        const point = this.local(event);
        this._cursor = point;
        if (this._drag) this._drag.to = point;
        if (this._drag || this._points.length) this.draw();
    }

    private up(event: PointerEvent): void {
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
        if (!this._drag) return;
        const start = this.screen(this._drag.from);
        const from = this._drag.from;
        this._drag = null;
        this._svg.releasePointerCapture(event.pointerId);
        this.draw();
        if (!start || distance(start, point) < MIN_DRAG) return;
        if (this._tool === 'rectangle') {
            // The rectangle is upright on the screen when it is finished.
            const corners = ([[point[0], start[1]], point, [start[0], point[1]]] as XY[]).map(corner => this.lonLat(corner));
            if (corners.every(corner => corner)) this.events.emit('region', { ring: closed([from, ...corners as LonLat[]]) });
        } else {
            const to = this.lonLat(point);
            if (to) this.events.emit('arrow', { from, to });
        }
    }

    private finishPolygon(): void {
        if (this._tool !== 'polygon' || this._points.length < 3) return;
        const ring = this._points;
        this._points = [];
        this._cursor = null;
        this.draw();
        this.events.emit('region', { ring: closed(ring) });
    }

    private shape(name: string, attributes: Record<string, string | number>): SVGElement {
        const element = document.createElementNS(NS, name);
        for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
        this._svg.appendChild(element);
        return element;
    }

    private draw(): void {
        this._svg.replaceChildren();
        // While a shape is in progress, redraw every frame: the vertices stay on the ground as the view moves.
        cancelAnimationFrame(this._frame);
        this._frame = this._points.length || this._drag ? requestAnimationFrame(() => this.draw()) : 0;
        const color = this.options.color?.() ?? '#1f77b4';
        const outline = { fill: color, 'fill-opacity': 0.15, stroke: color, 'stroke-width': 2, 'stroke-dasharray': '5 4' };
        const points = (list: XY[]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
        if (this._tool === 'polygon' && this._points.length) {
            const vertices = this._points.map(point => this.screen(point));
            if (vertices.every(vertex => vertex)) {
                const placed = vertices as XY[];
                this.shape('polygon', { ...outline, points: points(this._cursor ? [...placed, this._cursor] : placed) });
                for (const [cx, cy] of placed) this.shape('circle', { cx, cy, r: 4, fill: '#fff', stroke: color, 'stroke-width': 2 });
            }
        }
        if (!this._drag) return;
        const from = this.screen(this._drag.from), { to } = this._drag;
        if (!from) return;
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
const closed = (ring: LonLat[]): LonLat[] => [...ring, [ring[0][0], ring[0][1]]];
