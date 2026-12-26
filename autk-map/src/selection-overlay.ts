/**
 * @module SelectionOverlay
 * Interactive editor for `NamedSelection` regions and flow arrows on `AutkMap`.
 *
 * Committed polygon areas and flow arrows are rendered natively in WebGPU by `AutkMap` (draped
 * directly over the 3D terrain mesh when terrain is active, or on the ground plane underneath 3D
 * buildings in flat mode). This module coordinates `RegionDrawer` for drawing new shapes, projects
 * the arrows to the screen to find the one under the pointer, and handles terrain-accurate `move`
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

/** Live interaction state of a flow: how far a dragged region moved either end, and whether it is about to be deleted. */
export interface SelectionFlowVisualState {
    fromDelta: LonLat;
    toDelta: LonLat;
    isHoveredDelete: boolean;
}

type XY = [number, number];

type HoverDeleteTarget =
    | { kind: 'region'; selection: NamedSelection; place: { kind: 'region'; ring: Ring } }
    | { kind: 'arrow'; selection: NamedSelection; flow: Flow };

/** How a flow arrow looks: the width of its lines, the length of its head and the angle between head and shaft. */
export const ARROW_STYLE = { widthPx: 2.5, headPx: 14, headAngle: 0.45, opacity: 0.92 } as const;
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

/** The head of an arrow whose line ends in `tip`, coming from `before`: one barb, the tip and the other barb. */
export function arrowHead(before: XY, tip: XY, length: number): [XY, XY, XY] {
    const back = Math.atan2(before[1] - tip[1], before[0] - tip[0]);
    const barb = (turn: number): XY => [tip[0] + length * Math.cos(back + turn), tip[1] + length * Math.sin(back + turn)];
    return [barb(-ARROW_STYLE.headAngle), tip, barb(ARROW_STYLE.headAngle)];
}

/** Shaft and head of a flow arrow, in the units of its ends, where a CSS pixel covers `unitsPerPx` of them. */
export function arrowPaths(from: XY, to: XY, unitsPerPx: number): XY[][] {
    const length = Math.min(ARROW_STYLE.headPx * unitsPerPx, Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.45);
    return [[from, to], arrowHead(from, to, length)];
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
 * Interactive overlay coordinating terrain-accurate selection editing over `AutkMap`.
 */
export class SelectionOverlay {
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
        this._onRegion = callbacks?.onRegion;
        this._onArrow = callbacks?.onArrow;
        this._onStatus = callbacks?.onStatus;
        this._onToolChange = callbacks?.onToolChange;
        this._onVisualChange = callbacks?.onVisualChange;
        this._previewColor = callbacks?.previewColor ?? (() => '#126a82');
        this._createPopulatedSelection = callbacks?.createPopulatedSelection;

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

    /** Schedules a refresh of arrow hit paths. Use map.requestRender() to redraw the canvas. */
    scheduleRender(): void {
        if (this._renderPending || this._isDestroyed) return;
        this._renderPending = true;
        this._frame = requestAnimationFrame(() => {
            this._renderPending = false;
            this._frame = 0;
            if (!this._isDestroyed) this.render();
        });
    }

    /** Finds where all committed flow arrows are on the screen, for hit tests (the map draws them in WebGPU). */
    render(): void {
        if (this._isDestroyed) return;
        this._renderedArrows = [];

        const selections = this.map.namedSelections;
        if (selections.length === 0) return;

        for (const selection of selections) {
            for (const flow of selection.flows) {
                const { fromDelta, toDelta } = this.getFlowVisualState(selection, flow);
                const from: LonLat = [flow.a[0] + fromDelta[0], flow.a[1] + fromDelta[1]];
                const to: LonLat = [flow.b[0] + toDelta[0], flow.b[1] + toDelta[1]];
                for (const canvasPoints of this.visibleParts(from, to)) this._renderedArrows.push({ selection, flow, canvasPoints });
            }
        }
    }

    /** The parts of an arrow's line that are in front of the camera, each as at least two points of the canvas. */
    private visibleParts(from: LonLat, to: LonLat): XY[][] {
        const at = (t: number) => this.map.lonLatToScreen(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t);
        /** The visible point nearest to where the line passes behind the camera. */
        const edge = (hidden: number, shown: number): XY => {
            for (let i = 0; i < 12; i++) {
                const middle = (hidden + shown) / 2;
                if (at(middle)) shown = middle;
                else hidden = middle;
            }
            return at(shown)!;
        };
        // On flat ground the line is as straight on the canvas as on the map.
        const segments = this.map.hasTerrain ? TERRAIN_ARROW_SEGMENTS : 1;
        const parts: XY[][] = [];
        let previous: XY | null = null;
        for (let i = 0; i <= segments; i++) {
            const point = at(i / segments);
            if (point && previous) parts[parts.length - 1].push(point);
            else if (point) parts.push(i ? [edge((i - 1) / segments, i / segments), point] : [point]);
            else if (previous) parts[parts.length - 1].push(edge(i / segments, (i - 1) / segments));
            previous = point;
        }
        return parts;
    }

    /** Returns live drag/delete-hover visual overrides for a flow so its WebGPU arrow stays synchronized. */
    getFlowVisualState(selection: NamedSelection, flow: Flow): SelectionFlowVisualState {
        const drag = this._drag;
        const deltaAt = (place: Place): LonLat =>
            drag && samePlace(place, { kind: 'region', ring: drag.ring }) ? drag.delta : [0, 0];
        const hover = this._hoverDelete;
        return {
            fromDelta: deltaAt(flow.from),
            toDelta: deltaAt(flow.to),
            isHoveredDelete: hover?.kind === 'arrow' && hover.selection === selection && hover.flow === flow,
        };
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
        this._tool = 'none';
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
        return best && !this.map.isGroundOccluded(px, py) ? best : null;
    }

    private deleteTarget(px: number, py: number, touch: boolean): HoverDeleteTarget | null {
        const arrow = this.hitTestArrow(px, py, touch ? 22 : ARROW_HIT_RADIUS_PX);
        if (arrow) return { kind: 'arrow', ...arrow };
        const region = this.hitTestRegion(this.map.screenToLonLat(px, py)) ?? (touch ? this.touchEdge(px, py) : null);
        return region ? { kind: 'region', ...region } : null;
    }

    /** @internal A tap must end on the same selection that was under the finger at press time. */
    prepareDelete(event: PointerEvent): ((release: PointerEvent) => void) | undefined {
        const target = this.deleteTarget(...this.canvasPoint(event), true);
        if (!target) return;
        return release => {
            if (this._isDestroyed || this._tool !== 'delete') return;
            if (sameHoverTarget(target, this.deleteTarget(...this.canvasPoint(release), true))) this.deleteTargetItem(target);
        };
    }

    private deleteTargetItem(target: HoverDeleteTarget): void {
        if (target.kind === 'arrow') this.deleteFlow(target.selection, target.flow);
        else this.deleteRegion(target.selection, target.place);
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
            if (event.pointerType === 'touch') return false;
            const target = this.deleteTarget(px, py, false);
            if (!target) return false;
            event.stopPropagation();
            event.preventDefault();
            this.deleteTargetItem(target);
            return true;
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
            const nextHover = this.deleteTarget(px, py, false);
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
}
