/**
 * @module NamedSelection
 * Named, colored sets of places that maps, plots, and databases can share.
 *
 * - A **place** is one feature of a layer (by semantic feature id), or a region drawn in WGS84 `[lon, lat]`.
 * - A **flow** pairs two places: items that start in one and end in the other.
 * - A **named selection** holds places and flows, with a name, a color and change events.
 *
 * Nothing here touches the DOM, a map or a database: applications connect a selection to them.
 *
 * Not to be confused with `SelectionData`, the 0-based collection indices that a map or plot event carries.
 *
 * @example
 * const downtown = new NamedSelection('Downtown', '#1f77b4');
 * downtown.events.on(SelectionEvent.CHANGE, selection => console.log(selection.places.length));
 * downtown.addPlace({ kind: 'feature', layer: 'neighborhoods', id: 7 });
 * downtown.addPlace({ kind: 'region', ring: [[-74, 40.7], [-73.9, 40.7], [-73.9, 40.8], [-74, 40.7]] });
 * downtown.undo();   // takes back the region
 */
import type { Geometry } from 'geojson';
import { EventEmitter } from './event-emitter';

/** [longitude, latitude] in degrees. */
export type LonLat = [number, number];

/** A closed ring of [longitude, latitude] points: the last equals the first. */
export type Ring = LonLat[];

/** A place: one feature of a layer (by its semantic id), or a region drawn on the map. */
export type Place =
    | { kind: 'feature'; layer: string; id: string | number }
    | { kind: 'region'; ring: Ring };

/**
 * A flow: items that start in `from` and end in `to`. `a` and `b` are where it was drawn, kept for display.
 * What "start" and "end" mean for a dataset is supplied when evaluating or querying the flow.
 */
export interface Flow {
    from: Place;
    to: Place;
    a: LonLat;
    b: LonLat;
}

/** Event names emitted by {@link NamedSelection}. */
export enum SelectionEvent {
    /** Emitted after every mutation: place/flow add or remove, undo, clear, rename, or recolor. */
    CHANGE = 'change',
}

/** Events of a named selection. */
export interface NamedSelectionEvents extends Record<string, unknown> {
    /** After every change: a place or flow added or removed, an undo, a clear, a new name or color. */
    [SelectionEvent.CHANGE]: NamedSelection;
}

function isFinitePoint(pt: unknown): pt is LonLat {
    return Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]);
}

function validatePlace(place: Place): void {
    if (place.kind === 'feature') {
        if (typeof place.layer !== 'string' || place.layer.length === 0) {
            throw new Error('NamedSelection: feature place requires a non-empty layer name.');
        }
        if (typeof place.id === 'number') {
            if (!Number.isFinite(place.id)) {
                throw new Error('NamedSelection: feature place numeric id must be finite.');
            }
        } else if (typeof place.id === 'string') {
            if (place.id.length === 0) {
                throw new Error('NamedSelection: feature place string id must be non-empty.');
            }
        } else {
            throw new Error('NamedSelection: feature place id must be a string or finite number.');
        }
        return;
    }

    if (!Array.isArray(place.ring) || place.ring.length < 3 || !place.ring.every(isFinitePoint)) {
        throw new Error('NamedSelection: region place requires a ring of at least 3 finite [lon, lat] points.');
    }
}

function clonePlace(place: Place): Place {
    return place.kind === 'feature'
        ? { kind: 'feature', layer: place.layer, id: place.id }
        : { kind: 'region', ring: place.ring.map(([x, y]) => [x, y] as LonLat) };
}

function cloneFlow(flow: Flow): Flow {
    return {
        from: clonePlace(flow.from),
        to: clonePlace(flow.to),
        a: [flow.a[0], flow.a[1]],
        b: [flow.b[0], flow.b[1]],
    };
}

/** FNV-1a of the vertices, rounded to 1e-6 degrees: a short key for a region, for caches and table names. */
export function ringKey(ring: Ring): string {
    let h = 2166136261;
    for (const c of ring.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`).join(';')) {
        h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    }
    return (h >>> 0).toString(36);
}

/** A short key for a place, suitable for caches or lookup labels. Use {@link samePlace} for exact equality. */
export function placeKey(place: Place): string {
    return place.kind === 'feature' ? `f${place.layer}:${place.id}` : `r${ringKey(place.ring)}`;
}

/** Whether two places are the same feature, or regions with the same vertices (to 1e-6 degrees). */
export function samePlace(a: Place, b: Place): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === 'feature' && b.kind === 'feature') {
        return a.layer === b.layer && a.id === b.id;
    }
    if (a.kind === 'region' && b.kind === 'region') {
        if (a.ring.length !== b.ring.length) return false;
        for (let i = 0; i < a.ring.length; i++) {
            const pa = a.ring[i];
            const pb = b.ring[i];
            if (!isFinitePoint(pa) || !isFinitePoint(pb)) return false;
            if (pa[0].toFixed(6) !== pb[0].toFixed(6) || pa[1].toFixed(6) !== pb[1].toFixed(6)) {
                return false;
            }
        }
        return true;
    }
    return false;
}

/**
 * A set of places and flows with a name and a color. It is what a user builds by picking and drawing; maps,
 * plots, and databases read it. It keeps the order things were added in, for `undo`.
 */
export class NamedSelection {
    /** Emits {@link SelectionEvent.CHANGE} after every change. */
    readonly events = new EventEmitter<NamedSelectionEvents>();
    private _places: Place[] = [];
    private _flows: Flow[] = [];
    private _history: (Place | Flow)[] = [];

    constructor(private _name: string, private _color: string) {}

    /** The label shown for the selection. Setting it emits {@link SelectionEvent.CHANGE}. */
    get name(): string { return this._name; }
    set name(name: string) {
        if (name === this._name) return;
        this._name = name;
        this.changed();
    }

    /** The CSS color that marks the selection on the map and in plots. Setting it emits {@link SelectionEvent.CHANGE}. */
    get color(): string { return this._color; }
    set color(color: string) {
        if (color === this._color) return;
        this._color = color;
        this.changed();
    }

    /** Places whose members are selected, in the order they were added. */
    get places(): readonly Place[] { return this._places; }

    /** Flows from one place to another, in the order they were added. */
    get flows(): readonly Flow[] { return this._flows; }

    /** Whether the selection has no places and no flows. */
    get isEmpty(): boolean {
        return this._places.length === 0 && this._flows.length === 0;
    }

    /** Adds a place. A place equal to one already there is ignored. Returns whether it was added. */
    addPlace(place: Place): boolean {
        validatePlace(place);
        if (this.hasPlace(place)) return false;
        const stored = clonePlace(place);
        this._places.push(stored);
        this._history.push(stored);
        this.changed();
        return true;
    }

    /**
     * Removes the place equal to `place`. Returns whether there was one.
     * Pass `{ cascadeFlows: true }` to also remove any flows referencing that place in one change event.
     */
    removePlace(place: Place, options?: { cascadeFlows?: boolean }): boolean {
        const index = this._places.findIndex(p => samePlace(p, place));
        if (index < 0) return false;
        const [gone] = this._places.splice(index, 1);
        const historyIdx = this._history.indexOf(gone);
        if (historyIdx >= 0) this._history.splice(historyIdx, 1);
        if (options?.cascadeFlows) {
            for (let i = this._flows.length - 1; i >= 0; i--) {
                const flow = this._flows[i];
                if (samePlace(flow.from, gone) || samePlace(flow.to, gone)) {
                    this._flows.splice(i, 1);
                    const flowHistoryIdx = this._history.indexOf(flow);
                    if (flowHistoryIdx >= 0) this._history.splice(flowHistoryIdx, 1);
                }
            }
        }
        this.changed();
        return true;
    }

    /**
     * Translates a region by `[deltaLon, deltaLat]` in degrees and shifts any connected
     * flow endpoints and arrow anchors atomically, emitting a single change event.
     *
     * Also updates flows that reference `ring` even when the region place itself is stored
     * in another `NamedSelection`.
     *
     * @returns Whether a matching region place or flow endpoint was found and moved.
     */
    moveRegion(ring: Ring, delta: LonLat): boolean {
        if (!isFinitePoint(delta)) {
            throw new Error('NamedSelection: move delta must be a finite [deltaLon, deltaLat] pair.');
        }
        const [dLon, dLat] = delta;
        if (dLon === 0 && dLat === 0) return false;

        const target: Place = { kind: 'region', ring };
        const place = this._places.find(p => samePlace(p, target));
        const baseRing = place && place.kind === 'region' ? place.ring : ring;
        const movedRing: Ring = baseRing.map(([lon, lat]) => [lon + dLon, lat + dLat] as LonLat);
        const oldSnapshot: Place = place ? clonePlace(place) : clonePlace(target);

        let moved = false;
        if (place && place.kind === 'region') {
            place.ring = movedRing;
            moved = true;
        }

        for (const flow of this._flows) {
            if (samePlace(flow.from, oldSnapshot) && flow.from.kind === 'region') {
                flow.from = { kind: 'region', ring: movedRing.map(([lon, lat]) => [lon, lat] as LonLat) };
                flow.a = [flow.a[0] + dLon, flow.a[1] + dLat];
                moved = true;
            }
            if (samePlace(flow.to, oldSnapshot) && flow.to.kind === 'region') {
                flow.to = { kind: 'region', ring: movedRing.map(([lon, lat]) => [lon, lat] as LonLat) };
                flow.b = [flow.b[0] + dLon, flow.b[1] + dLat];
                moved = true;
            }
        }

        if (!moved) return false;
        this.changed();
        return true;
    }

    hasPlace(place: Place): boolean {
        return this._places.some(p => samePlace(p, place));
    }

    /** Whether there is a flow between places equal to `flow.from` and `flow.to`. */
    hasFlow(flow: Pick<Flow, 'from' | 'to'>): boolean {
        return this.flowIndex(flow) >= 0;
    }

    /**
     * Adds a flow. A flow between the same two places as one already there is ignored, even if drawn elsewhere.
     * Returns whether it was added.
     */
    addFlow(flow: Flow): boolean {
        validatePlace(flow.from);
        validatePlace(flow.to);
        if (!isFinitePoint(flow.a) || !isFinitePoint(flow.b)) {
            throw new Error('NamedSelection: flow endpoints a and b must be finite [lon, lat] points.');
        }
        if (this.hasFlow(flow)) return false;
        const stored = cloneFlow(flow);
        this._flows.push(stored);
        this._history.push(stored);
        this.changed();
        return true;
    }

    /** Removes the flow between places equal to `flow.from` and `flow.to`. Returns whether there was one. */
    removeFlow(flow: Pick<Flow, 'from' | 'to'>): boolean {
        return this.remove(this._flows, this.flowIndex(flow));
    }

    /** Takes back the last place or flow added that is still there. Returns whether there was one. */
    undo(): boolean {
        const last = this._history.pop();
        if (!last) return false;
        for (const list of [this._places, this._flows] as (Place | Flow)[][]) {
            const i = list.indexOf(last);
            if (i >= 0) list.splice(i, 1);
        }
        this.changed();
        return true;
    }

    /** Removes every place and flow. Keeps the name and color. Does nothing when already empty. */
    clear(): void {
        if (this.isEmpty) return;
        this._places = [];
        this._flows = [];
        this._history = [];
        this.changed();
    }

    private remove<T extends Place | Flow>(list: T[], i: number): boolean {
        if (i < 0) return false;
        // Entries are unique (repeated adds are ignored), so the history holds `gone` exactly once.
        const [gone] = list.splice(i, 1);
        this._history.splice(this._history.indexOf(gone), 1);
        this.changed();
        return true;
    }

    private flowIndex(flow: Pick<Flow, 'from' | 'to'>): number {
        return this._flows.findIndex(f => samePlace(f.from, flow.from) && samePlace(f.to, flow.to));
    }

    private changed(): void {
        this.events.emit(SelectionEvent.CHANGE, this);
    }
}

// ---------- geometry ----------

const EDGE_EPSILON = 1e-12;

/** 1 if a point is strictly inside a closed ring (even-odd rule), 0 if it is on the ring, -1 if outside. */
function ringSide(pt: LonLat, ring: number[][]): -1 | 0 | 1 {
    if (ring.length < 3) return -1;
    const [x, y] = pt;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        const dx = xj - xi;
        const dy = yj - yi;
        const len = Math.hypot(dx, dy);
        const onLine = len === 0
            ? Math.hypot(x - xi, y - yi) <= EDGE_EPSILON
            : Math.abs(dx * (y - yi) - dy * (x - xi)) <= EDGE_EPSILON * len;
        if (
            onLine &&
            x >= Math.min(xi, xj) - EDGE_EPSILON && x <= Math.max(xi, xj) + EDGE_EPSILON &&
            y >= Math.min(yi, yj) - EDGE_EPSILON && y <= Math.max(yi, yj) + EDGE_EPSILON
        ) {
            return 0;
        }
        if ((yi > y) !== (yj > y) && x < (dx * (y - yi)) / dy + xi) inside = !inside;
    }
    return inside ? 1 : -1;
}

/**
 * Whether a point is inside a closed ring (even-odd rule). Points on the ring count as inside,
 * matching OGC `ST_Covers` boundary semantics.
 */
export function pointInRing(pt: LonLat, ring: number[][]): boolean {
    return ringSide(pt, ring) >= 0;
}

/**
 * Whether a point is inside a GeoJSON Polygon, MultiPolygon, or GeometryCollection containing them.
 * Points in a hole are outside, but points on any ring (including a hole boundary) are inside (`ST_Covers`).
 * Other geometries contain nothing.
 */
export function pointInGeometry(pt: LonLat, geometry: Geometry | null | undefined): boolean {
    if (!geometry) return false;
    const inPolygon = (rings: number[][][]) =>
        rings.length > 0 && pointInRing(pt, rings[0]) && !rings.slice(1).some(r => ringSide(pt, r) > 0);
    if (geometry.type === 'Polygon') return inPolygon(geometry.coordinates);
    if (geometry.type === 'MultiPolygon') return geometry.coordinates.some(inPolygon);
    if (geometry.type === 'GeometryCollection') return geometry.geometries.some(g => pointInGeometry(pt, g));
    return false;
}
