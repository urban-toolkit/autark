/**
 * @module SelectionOverlay
 * Interactive editor and flow-arrow overlay for `NamedSelection` regions and arrows on `AutkMap`.
 *
 * Committed polygon areas are rendered natively in WebGPU by `AutkMap` (draped directly over
 * the 3D terrain mesh when terrain is active, or on the ground plane underneath 3D buildings in
 * flat mode). This module coordinates `RegionDrawer` for drawing new shapes, renders directional
 * flow arrows projected onto the ground/terrain surface, and handles terrain-accurate `move`
 * and `delete` interactions via capture-phase canvas pointer events.
 */
import { pointInRing, samePlace } from '@urban-toolkit/autk-core';
import type { Flow, LonLat, NamedSelection, Place, Ring } from '@urban-toolkit/autk-core';

import type { MapSelectionDrawingOptions } from './api';
import type { AutkMap } from './map';
import { MapCamera } from './map-camera';
import { RegionDrawer, RegionDrawerEvent } from './region-drawer';
import type { DrawTool } from './region-drawer';
import { MapEvent } from './types-events';

/** Active interaction tool for the native map selection editor. */
export type SelectionTool = DrawTool | 'move' | 'delete';

/** Live interaction state queried by `AutkMap` when building draped WebGPU selection layers. */
export interface SelectionRegionVisualState {
    delta: LonLat;
    isDragged: boolean;
    isHoveredDelete: boolean;
}

type XY = [number, number];

type HoverDeleteTarget =
    | { kind: 'region'; selection: NamedSelection; place: { kind: 'region'; ring: Ring } }
    | { kind: 'arrow'; selection: NamedSelection; flow: Flow };

const SVG_NS = 'http://www.w3.org/2000/svg';
const ARROW_HIT_RADIUS_PX = 10;
const TERRAIN_ARROW_SEGMENTS = 24;

function isEditableTarget(target: EventTarget | null): boolean {
    if (!target || typeof target !== 'object') return false;
    const el = target as { tagName?: string; isContentEditable?: boolean };
    if (el.isContentEditable) return true;
    const tag = el.tagName?.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSegment(ax: number, ay: number, bx: number, by: number, px: number, py: number): boolean {
    return px >= Math.min(ax, bx) && px <= Math.max(ax, bx)
        && py >= Math.min(ay, by) && py <= Math.max(ay, by);
}

function segmentsIntersect(
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number,
): boolean {
    const o1 = orient(ax, ay, bx, by, cx, cy);
    const o2 = orient(ax, ay, bx, by, dx, dy);
    const o3 = orient(cx, cy, dx, dy, ax, ay);
    const o4 = orient(cx, cy, dx, dy, bx, by);
    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true;
    if (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) return true;
    if (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) return true;
    if (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
    if (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by)) return true;
    return false;
}

function hasSelfIntersection(ring: Ring): boolean {
    const edgeCount = ring.length - 1;
    for (let i = 0; i < edgeCount; i++) {
        for (let j = i + 2; j < edgeCount; j++) {
            if (i === 0 && j === edgeCount - 1) continue;
            if (segmentsIntersect(
                ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1],
                ring[j][0], ring[j][1], ring[j + 1][0], ring[j + 1][1],
            )) {
                return true;
            }
        }
    }
    return false;
}

function pointToSegmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 1e-9) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointToPolylineDistance(px: number, py: number, pts: readonly XY[]): number {
    let minDist = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
        const d = pointToSegmentDistance(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        if (d < minDist) minDist = d;
    }
    return minDist;
}

function sameHoverTarget(a: HoverDeleteTarget | null, b: HoverDeleteTarget | null): boolean {
    if (a === b) return true;
    if (!a || !b || a.kind !== b.kind || a.selection !== b.selection) return false;
    if (a.kind === 'region' && b.kind === 'region') {
        return samePlace(a.place, b.place);
    }
    if (a.kind === 'arrow' && b.kind === 'arrow') {
        return a.flow === b.flow;
    }
    return false;
}

/**
 * Interactive overlay rendering flow arrows and coordinating terrain-accurate selection editing over `AutkMap`.
 */
export class SelectionOverlay {
    private readonly _svg: SVGSVGElement;
    private readonly _host: HTMLElement;
    private readonly _drawer: RegionDrawer;
    private _tool: SelectionTool = 'none';
    private _isDestroyed = false;
    private _frame = 0;
    private _renderPending = false;
    private _drag: {
        selection: NamedSelection;
        ring: Ring;
        startLonLat: LonLat;
        delta: LonLat;
        pointerId: number;
    } | null = null;
    private _hoverDelete: HoverDeleteTarget | null = null;
    private _renderedArrows: { selection: NamedSelection; flow: Flow; canvasPoints: XY[] }[] = [];
    private readonly _unsubscribeCamera: () => void;
    private readonly _unsubscribeSelections: () => void;
    private readonly _resizeObserver: ResizeObserver | null;
    private readonly _onStatus?: (message: string) => void;
    private readonly _onToolChange?: (tool: SelectionTool) => void;
    private readonly _onVisualChange?: () => void;
    private readonly _previewColor: () => string;
    private readonly _createPopulatedSelection?: (populate: (selection: NamedSelection) => void) => NamedSelection;
    private readonly _onRegion?: MapSelectionDrawingOptions['onRegion'];
    private readonly _onArrow?: MapSelectionDrawingOptions['onArrow'];
    private readonly _onKey = (event: KeyboardEvent) => {
        if (this._isDestroyed || event.defaultPrevented || isEditableTarget(event.target)) return;
        if (event.key === 'Escape' && this._drag) {
            event.preventDefault();
            this.cancelMoveDrag();
        }
    };
    private readonly _onCanvasPointerLeave = () => this.handleCanvasPointerLeave();

    constructor(
        private readonly map: AutkMap,
        host: HTMLElement,
        callbacks?: MapSelectionDrawingOptions & {
            onStatus?: (message: string) => void;
            onToolChange?: (tool: SelectionTool) => void;
            onVisualChange?: () => void;
            previewColor?: () => string;
            createPopulatedSelection?: (populate: (selection: NamedSelection) => void) => NamedSelection;
        },
    ) {
        this._host = host;
        this._onRegion = callbacks?.onRegion;
        this._onArrow = callbacks?.onArrow;
        this._onStatus = callbacks?.onStatus;
        this._onToolChange = callbacks?.onToolChange;
        this._onVisualChange = callbacks?.onVisualChange;
        this._previewColor = callbacks?.previewColor ?? (() => '#126a82');
        this._createPopulatedSelection = callbacks?.createPopulatedSelection;

        this._svg = document.createElementNS(SVG_NS, 'svg');
        this._svg.setAttribute('class', 'autk-selection-overlay');
        this._svg.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;touch-action:none;z-index:2;overflow:hidden';
        host.appendChild(this._svg);

        this._drawer = new RegionDrawer(map, host, {
            color: () => (this._tool === 'arrow' ? '#0f172a' : this._previewColor()),
        });

        this._drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => this.handleDrawnRegion(ring));
        this._drawer.events.on(RegionDrawerEvent.ARROW, ({ from, to }) => this.handleDrawnArrow(from, to));

        this.map.canvas.addEventListener('pointerleave', this._onCanvasPointerLeave);

        document.addEventListener('keydown', this._onKey);

        this._unsubscribeCamera = map.camera instanceof MapCamera
            ? map.camera.addChangeListener(() => this.scheduleRender())
            : (() => {});
        const onNamedSelection = () => this.scheduleRender();
        map.events.on(MapEvent.NAMED_SELECTION, onNamedSelection);
        this._unsubscribeSelections = () => {
            map.events.off(MapEvent.NAMED_SELECTION, onNamedSelection);
        };

        if (typeof ResizeObserver !== 'undefined') {
            this._resizeObserver = new ResizeObserver(() => this.scheduleRender());
            this._resizeObserver.observe(map.canvas);
        } else {
            this._resizeObserver = null;
        }

        this.render();
    }

    /** Currently active editing tool. */
    get tool(): SelectionTool {
        return this._tool;
    }

    /** Returns live drag/delete-hover visual overrides for a region so WebGPU layers stay synchronized. */
    getRegionVisualState(selection: NamedSelection, ring: Ring): SelectionRegionVisualState {
        const target: Place = { kind: 'region', ring };
        const isDragged = this._drag !== null
            && this._drag.selection === selection
            && samePlace({ kind: 'region', ring: this._drag.ring }, target);
        const isHoveredDelete = this._hoverDelete !== null
            && this._hoverDelete.kind === 'region'
            && this._hoverDelete.selection === selection
            && samePlace(this._hoverDelete.place, target);
        return {
            delta: isDragged ? this._drag!.delta : [0, 0],
            isDragged,
            isHoveredDelete,
        };
    }

    finishPolygon(): boolean { return this._drawer.finishPolygon(); }

    cancelDrawing(): boolean { return this._drawer.cancel(); }

    /** Switches the active selection editor tool. */
    setTool(tool: SelectionTool): void {
        if (this._isDestroyed) return;
        this.cancelMoveDrag();
        const hadHover = this._hoverDelete !== null;
        this._hoverDelete = null;
        this.setCanvasCursor('');
        this._tool = tool;
        if (tool === 'polygon' || tool === 'rectangle' || tool === 'arrow') {
            this._drawer.setTool(tool);
        } else {
            this._drawer.setTool('none');
        }
        if (hadHover) {
            this._onVisualChange?.();
        }
        this.render();
        this._onToolChange?.(tool);
    }

    /** Schedules a coalesced redraw of all committed flow arrows. */
    scheduleRender(): void {
        if (this._renderPending || this._isDestroyed) return;
        this._renderPending = true;
        this._frame = requestAnimationFrame(() => {
            this._renderPending = false;
            this._frame = 0;
            if (!this._isDestroyed) this.render();
        });
    }

    /** Renders all committed flow arrows synchronously (regions render natively in WebGPU). */
    render(): void {
        if (this._isDestroyed) return;
        this._svg.replaceChildren();
        this._renderedArrows = [];

        const selections = this.map.namedSelections;
        if (selections.length === 0) return;

        const [ox, oy] = this.canvasOffset();
        const dragPlace: Place | null = this._drag ? { kind: 'region', ring: this._drag.ring } : null;
        const sampleCount = this.map.hasTerrain ? TERRAIN_ARROW_SEGMENTS : 1;

        for (const selection of selections) {
            for (const flow of selection.flows) {
                const fromDelta: LonLat = this._drag && dragPlace && samePlace(flow.from, dragPlace)
                    ? this._drag.delta
                    : [0, 0];
                const toDelta: LonLat = this._drag && dragPlace && samePlace(flow.to, dragPlace)
                    ? this._drag.delta
                    : [0, 0];

                const startLon = flow.a[0] + fromDelta[0];
                const startLat = flow.a[1] + fromDelta[1];
                const endLon = flow.b[0] + toDelta[0];
                const endLat = flow.b[1] + toDelta[1];

                const canvasPoints: XY[] = [];
                let allVisible = true;
                for (let i = 0; i <= sampleCount; i++) {
                    const t = i / sampleCount;
                    const pt = this.map.lonLatToScreen(
                        startLon + (endLon - startLon) * t,
                        startLat + (endLat - startLat) * t,
                    );
                    if (!pt) {
                        allVisible = false;
                        break;
                    }
                    canvasPoints.push(pt);
                }
                if (!allVisible || canvasPoints.length < 2) continue;

                this._renderedArrows.push({ selection, flow, canvasPoints });
                const hostPoints: XY[] = canvasPoints.map(([x, y]) => [x + ox, y + oy]);
                const isHoveredDelete = this._hoverDelete !== null
                    && this._hoverDelete.kind === 'arrow'
                    && this._hoverDelete.selection === selection
                    && this._hoverDelete.flow === flow;
                this.appendArrow(hostPoints, selection.color, isHoveredDelete);
            }
        }
    }

    /** Tears down the overlay, internal drawer, and all listeners. */
    destroy(): void {
        if (this._isDestroyed) return;
        this._isDestroyed = true;
        this._drag = null;
        this._hoverDelete = null;
        this._renderedArrows = [];
        this.setCanvasCursor('');
        if (this._renderPending && this._frame) {
            cancelAnimationFrame(this._frame);
        }
        this._renderPending = false;
        this._frame = 0;
        this.map.canvas.removeEventListener('pointerleave', this._onCanvasPointerLeave);
        this._unsubscribeCamera();
        this._unsubscribeSelections();
        this._resizeObserver?.disconnect();
        document.removeEventListener('keydown', this._onKey);
        this._drawer.destroy();
        this._svg.replaceChildren();
        this._svg.remove();
        this._tool = 'none';
    }

    private appendArrow(points: readonly XY[], color: string, isHoveredDelete: boolean): void {
        const group = document.createElementNS(SVG_NS, 'g');
        const strokeColor = isHoveredDelete ? '#dc2626' : (color || '#0f172a');
        const opacity = '0.92';
        const prev = points[points.length - 2];
        const tip = points[points.length - 1];
        const angle = Math.atan2(tip[1] - prev[1], tip[0] - prev[0]);
        let totalLen = 0;
        for (let i = 0; i < points.length - 1; i++) {
            totalLen += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
        }
        const headLen = Math.min(14, totalLen * 0.45);
        const h0: XY = [tip[0] + headLen * Math.cos(angle + Math.PI - 0.45), tip[1] + headLen * Math.sin(angle + Math.PI - 0.45)];
        const h1: XY = [tip[0] + headLen * Math.cos(angle + Math.PI + 0.45), tip[1] + headLen * Math.sin(angle + Math.PI + 0.45)];

        const shaft = document.createElementNS(SVG_NS, 'polyline');
        shaft.setAttribute('points', points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '));
        shaft.setAttribute('fill', 'none');
        shaft.setAttribute('stroke', strokeColor);
        shaft.setAttribute('stroke-width', '2.5');
        shaft.setAttribute('stroke-opacity', opacity);
        shaft.setAttribute('stroke-linecap', 'round');
        shaft.setAttribute('stroke-linejoin', 'round');
        shaft.style.pointerEvents = 'none';

        const head = document.createElementNS(SVG_NS, 'polyline');
        head.setAttribute('points', `${h0[0].toFixed(1)},${h0[1].toFixed(1)} ${tip[0].toFixed(1)},${tip[1].toFixed(1)} ${h1[0].toFixed(1)},${h1[1].toFixed(1)}`);
        head.setAttribute('fill', 'none');
        head.setAttribute('stroke', strokeColor);
        head.setAttribute('stroke-width', '2.5');
        head.setAttribute('stroke-opacity', opacity);
        head.setAttribute('stroke-linecap', 'round');
        head.setAttribute('stroke-linejoin', 'round');
        head.style.pointerEvents = 'none';

        group.appendChild(shaft);
        group.appendChild(head);
        this._svg.appendChild(group);
    }

    private hitTestRegion(lonLat: LonLat | null): { selection: NamedSelection; place: { kind: 'region'; ring: Ring } } | null {
        if (!lonLat) return null;
        const selections = this.map.namedSelections;
        for (let si = selections.length - 1; si >= 0; si--) {
            const selection = selections[si];
            for (let pi = selection.places.length - 1; pi >= 0; pi--) {
                const place = selection.places[pi];
                if (place.kind === 'region' && pointInRing(lonLat, place.ring)) {
                    return { selection, place };
                }
            }
        }
        return null;
    }

    // Preserve exact containment and z-order before considering a nearby boundary.
    private touchEdge(px: number, py: number) {
        let nearest = 12;
        let hit: ReturnType<SelectionOverlay['hitTestRegion']> = null;
        for (const selection of this.map.namedSelections) {
            for (const place of selection.places) {
                if (place.kind !== 'region') continue;
                const points = place.ring.map(([x, y]) => this.map.lonLatToScreen(x, y));
                if (!points.every((p): p is XY => p !== null)) continue;
                const distance = pointToPolylineDistance(px, py, points);
                if (distance <= nearest) {
                    hit = { selection, place };
                    nearest = distance;
                }
            }
        }
        return hit;
    }

    private hitTestArrow(px: number, py: number, radius = ARROW_HIT_RADIUS_PX): { selection: NamedSelection; flow: Flow } | null {
        let best: { selection: NamedSelection; flow: Flow } | null = null;
        let bestDist = radius;
        for (let i = this._renderedArrows.length - 1; i >= 0; i--) {
            const entry = this._renderedArrows[i];
            const dist = pointToPolylineDistance(px, py, entry.canvasPoints);
            if (dist <= bestDist) {
                bestDist = dist;
                best = { selection: entry.selection, flow: entry.flow };
            }
        }
        return best;
    }

    /** Handles a canvas `pointerdown` from `MouseEvents`. Returns `true` when consumed by move/delete. */
    handlePointerDown(event: PointerEvent): boolean {
        if (this._isDestroyed) return false;
        // Another contact must not take over the gesture while a region is being moved.
        if (this._drag && this._drag.pointerId !== event.pointerId) {
            event.stopPropagation();
            event.preventDefault();
            return true;
        }
        if (event.button !== 0) return false;
        if (this._tool !== 'move' && this._tool !== 'delete') return false;
        if (this._tool === 'move' && event.shiftKey) return false;

        const [px, py] = this.canvasPoint(event);
        if (this._tool === 'delete') {
            const arrowHit = this.hitTestArrow(px, py, event.pointerType === 'touch' ? 22 : ARROW_HIT_RADIUS_PX);
            if (arrowHit) {
                event.stopPropagation();
                event.preventDefault();
                this.deleteFlow(arrowHit.selection, arrowHit.flow);
                return true;
            }
            const regionHit = this.hitTestRegion(this.map.screenToLonLat(px, py)) ??
            (event.pointerType === 'touch' ? this.touchEdge(px, py) : null);
            if (regionHit) {
                event.stopPropagation();
                event.preventDefault();
                this.deleteRegion(regionHit.selection, regionHit.place);
                return true;
            }
            return false;
        }

        const startLonLat = this.map.screenToLonLat(px, py);
        const regionHit = this.hitTestRegion(startLonLat) ??
            (event.pointerType === 'touch' ? this.touchEdge(px, py) : null);
        if (regionHit && startLonLat) {
            this.startMoveDrag(event, regionHit.selection, regionHit.place.ring, startLonLat);
            return true;
        }
        return false;
    }

    /** Handles a document `pointermove` from `MouseEvents`. Returns `true` while dragging a region. */
    handlePointerMove(event: PointerEvent): boolean {
        if (this._isDestroyed) return false;
        if (this._drag && this._drag.pointerId === event.pointerId) {
            event.stopPropagation();
            event.preventDefault();
            const [px, py] = this.canvasPoint(event);
            const current = this.map.screenToLonLat(px, py);
            if (current) {
                this._drag.delta = [current[0] - this._drag.startLonLat[0], current[1] - this._drag.startLonLat[1]];
                this._onVisualChange?.();
                this.render();
            }
            return true;
        }

        if (event.target !== this.map.canvas) return false;

        if (this._tool === 'move') {
            const [px, py] = this.canvasPoint(event);
            const hit = this.hitTestRegion(this.map.screenToLonLat(px, py));
            this.setCanvasCursor(hit ? 'grab' : '');
            return false;
        }

        if (this._tool === 'delete') {
            const [px, py] = this.canvasPoint(event);
            const arrowHit = this.hitTestArrow(px, py);
            let nextHover: HoverDeleteTarget | null = null;
            if (arrowHit) {
                nextHover = { kind: 'arrow', selection: arrowHit.selection, flow: arrowHit.flow };
            } else {
                const regionHit = this.hitTestRegion(this.map.screenToLonLat(px, py));
                if (regionHit) {
                    nextHover = { kind: 'region', selection: regionHit.selection, place: regionHit.place };
                }
            }
            this.setCanvasCursor(nextHover ? 'pointer' : '');
            if (!sameHoverTarget(this._hoverDelete, nextHover)) {
                this._hoverDelete = nextHover;
                this._onVisualChange?.();
                this.render();
            }
        }
        return false;
    }

    /** Handles a document `pointerup` from `MouseEvents`. Returns `true` when finishing a region drag. */
    handlePointerUp(event: PointerEvent): boolean {
        if (this._isDestroyed || !this._drag || this._drag.pointerId !== event.pointerId) return false;
        event.stopPropagation();
        event.preventDefault();
        const { selection, ring, delta, pointerId } = this._drag;
        this._drag = null;
        this.releaseCapture(pointerId);
        this.setCanvasCursor(this._tool === 'move' ? 'grab' : '');
        if (delta[0] !== 0 || delta[1] !== 0) {
            for (const candidate of [...this.map.namedSelections]) {
                candidate.moveRegion(ring, delta);
            }
            this._onVisualChange?.();
            this._onStatus?.(`Moved ${selection.name}.`);
        } else {
            this._onVisualChange?.();
            this.render();
        }
        return true;
    }

    /** Handles a document `pointercancel` from `MouseEvents`. Returns `true` when cancelling a region drag. */
    handlePointerCancel(event: PointerEvent): boolean {
        if (this._isDestroyed || !this._drag || this._drag.pointerId !== event.pointerId) return false;
        event.stopPropagation();
        this.cancelMoveDrag();
        return true;
    }

    private handleCanvasPointerLeave(): void {
        if (this._isDestroyed || this._drag) return;
        this.setCanvasCursor('');
        if (this._hoverDelete) {
            this._hoverDelete = null;
            this._onVisualChange?.();
            this.render();
        }
    }

    private deleteRegion(selection: NamedSelection, place: { kind: 'region'; ring: Ring }): void {
        this._hoverDelete = null;
        this.setCanvasCursor('');
        selection.removePlace(place, { cascadeFlows: true });
        for (const other of [...this.map.namedSelections]) {
            if (other === selection) continue;
            const attached = other.flows.filter(flow => samePlace(flow.from, place) || samePlace(flow.to, place));
            for (const flow of attached) other.removeFlow(flow);
            if (attached.length && other.isEmpty) this.map.removeNamedSelection(other);
        }
        if (selection.isEmpty) {
            this.map.removeNamedSelection(selection);
        }
        if (!this.map.namedSelections.some((s) => !s.isEmpty)) {
            this.map.setSelectionTool('none');
        }
        this._onVisualChange?.();
        this._onStatus?.('Selection deleted.');
    }

    private deleteFlow(selection: NamedSelection, flow: Flow): void {
        this._hoverDelete = null;
        this.setCanvasCursor('');
        selection.removeFlow(flow);
        if (selection.isEmpty) {
            this.map.removeNamedSelection(selection);
        }
        if (!this.map.namedSelections.some((s) => !s.isEmpty)) {
            this.map.setSelectionTool('none');
        }
        this._onVisualChange?.();
        this._onStatus?.('Flow arrow deleted.');
    }

    private createSelection(populate: (selection: NamedSelection) => void): NamedSelection {
        if (this._createPopulatedSelection) {
            return this._createPopulatedSelection(populate);
        }
        const selection = this.map.createNamedSelection();
        populate(selection);
        return selection;
    }

    private handleDrawnRegion(ring: Ring): void {
        if (this._onRegion) return this._onRegion(ring);
        if (ring.length < 4 || hasSelfIntersection(ring)) {
            this._onStatus?.('Region ignored: polygon edges must not self-intersect.');
            return;
        }
        const created = this.createSelection((selection) => {
            selection.addPlace({ kind: 'region', ring });
        });
        this._onStatus?.(`Created ${created.name}.`);
    }

    private handleDrawnArrow(from: LonLat, to: LonLat): void {
        if (this._onArrow) return this._onArrow(from, to);
        const regionRings: Ring[] = [];
        for (const selection of this.map.namedSelections) {
            for (const place of selection.places) {
                if (place.kind === 'region') {
                    regionRings.push(place.ring);
                }
            }
        }
        if (regionRings.length === 0) {
            this._onStatus?.('Draw regions first, then drag a flow arrow between them.');
            return;
        }
        const originRing = [...regionRings].reverse().find((ring) => pointInRing(from, ring));
        const destRing = [...regionRings].reverse().find((ring) => pointInRing(to, ring));
        if (!originRing || !destRing) {
            this._onStatus?.('Start and end the flow arrow inside two drawn regions.');
            return;
        }
        const flowSpec: Flow = {
            from: { kind: 'region', ring: originRing },
            to: { kind: 'region', ring: destRing },
            a: from,
            b: to,
        };
        if (this.map.namedSelections.some((selection) => selection.hasFlow(flowSpec))) {
            this._onStatus?.('That flow arrow already exists.');
            return;
        }
        const created = this.createSelection((selection) => {
            selection.addFlow(flowSpec);
        });
        this._onStatus?.(`Created flow ${created.name}.`);
    }

    private startMoveDrag(event: PointerEvent, selection: NamedSelection, ring: Ring, startLonLat: LonLat): void {
        if (this._isDestroyed || this._tool !== 'move' || event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        if (typeof this.map.canvas.setPointerCapture === 'function') {
            this.map.canvas.setPointerCapture(event.pointerId);
        }
        this.setCanvasCursor('grabbing');
        this._drag = {
            selection,
            ring: ring.map(([lon, lat]) => [lon, lat] as LonLat),
            startLonLat,
            delta: [0, 0],
            pointerId: event.pointerId,
        };
        this._onVisualChange?.();
        this.render();
    }

    private cancelMoveDrag(): void {
        if (!this._drag) return;
        const { pointerId } = this._drag;
        this._drag = null;
        this.releaseCapture(pointerId);
        this.setCanvasCursor('');
        this._onVisualChange?.();
        this.render();
    }

    private releaseCapture(pointerId: number): void {
        const canvas = this.map.canvas;
        if (typeof canvas.hasPointerCapture === 'function' && !canvas.hasPointerCapture(pointerId)) {
            return;
        }
        if (typeof canvas.releasePointerCapture === 'function') {
            canvas.releasePointerCapture(pointerId);
        }
    }

    private setCanvasCursor(cursor: string): void {
        if (this.map.canvas.style) {
            this.map.canvas.style.cursor = cursor;
        }
    }

    private canvasPoint(event: PointerEvent): XY {
        const rect = this.map.canvas.getBoundingClientRect();
        return [event.clientX - rect.left, event.clientY - rect.top];
    }

    private canvasOffset(): XY {
        const hostRect = typeof this._host.getBoundingClientRect === 'function'
            ? this._host.getBoundingClientRect()
            : null;
        const canvasRect = this.map.canvas.getBoundingClientRect();
        if (!hostRect) return [0, 0];
        return [canvasRect.left - hostRect.left, canvasRect.top - hostRect.top];
    }
}
