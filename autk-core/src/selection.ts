/**
 * @module NamedSelection
 * Named, colored sets of places that the map, the plots and the database can share.
 *
 * - A **place** is one feature of a map layer, or a region drawn on the map.
 * - A **flow** pairs two places: items that start in one and end in the other.
 * - A **named selection** holds places and flows, with a name, a color and change events.
 *
 * Nothing here touches the DOM, a map or a database: a page connects a selection to them. `autk-db` turns a
 * selection into a SQL condition (`selectionSql`), and `autk-map`'s `RegionDrawer` produces regions to add to one.
 *
 * Not to be confused with `SelectionData`, the feature indices that a map or plot event carries.
 *
 * @example
 * const downtown = new NamedSelection('Downtown', '#1f77b4');
 * downtown.events.on('change', selection => console.log(selection.places.length));
 * downtown.addPlace({ kind: 'feature', layer: 'neighborhoods', id: 7 });
 * downtown.addPlace({ kind: 'region', ring: [[-74, 40.7], [-73.9, 40.7], [-73.9, 40.8], [-74, 40.7]] });
 * downtown.undo();   // takes back the region
 */
import { EventEmitter } from './event-emitter';

/** [longitude, latitude] in degrees. */
export type LonLat = [number, number];

/** A closed ring of [longitude, latitude] points: the last equals the first. */
export type Ring = LonLat[];

/** A place: one feature of a layer (by its id), or a region drawn on the map. */
export type Place =
    | { kind: 'feature'; layer: string; id: number }
    | { kind: 'region'; ring: Ring };

/**
 * A flow: items that start in `from` and end in `to`. `a` and `b` are where it was drawn, kept for display.
 * What "start" and "end" mean for a table is given when the flow is turned into SQL.
 */
export interface Flow {
    from: Place;
    to: Place;
    a: LonLat;
    b: LonLat;
}

/** Events of a named selection. */
export interface NamedSelectionEvents extends Record<string, unknown> {
    /** After every change: a place or flow added or removed, an undo, a clear, a new name or color. */
    change: NamedSelection;
}

/** FNV-1a of the vertices, rounded to 1e-6 degrees: a short key for a region, for caches and table names. */
export function ringKey(ring: Ring): string {
    let h = 2166136261;
    for (const c of ring.map(([x, y]) => `${x.toFixed(6)},${y.toFixed(6)}`).join(';')) {
        h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    }
    return (h >>> 0).toString(36);
}

/** A key that is equal for equal places. */
export function placeKey(place: Place): string {
    return place.kind === 'feature' ? `f${place.layer}:${place.id}` : `r${ringKey(place.ring)}`;
}

/** Whether two places are the same feature, or regions with the same vertices. */
export const samePlace = (a: Place, b: Place): boolean => placeKey(a) === placeKey(b);

/**
 * A set of places and flows with a name and a color. It is what a user builds by picking and drawing; the map,
 * the plots and the database read it. It keeps the order things were added in, for `undo`.
 */
export class NamedSelection {
    /** Emits `change` after every change. */
    readonly events = new EventEmitter<NamedSelectionEvents>();
    private _places: Place[] = [];
    private _flows: Flow[] = [];
    private _history: (Place | Flow)[] = [];

    constructor(private _name: string, private _color: string) {}

    /** The label shown for the selection. Setting it emits `change`. */
    get name(): string { return this._name; }
    set name(name: string) {
        if (name === this._name) return;
        this._name = name;
        this.changed();
    }

    /** The CSS color that marks the selection on the map and in the plots. Setting it emits `change`. */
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
        if (this.hasPlace(place)) return false;
        this._places.push(place);
        this._history.push(place);
        this.changed();
        return true;
    }

    /** Removes the place equal to `place`. Returns whether there was one. */
    removePlace(place: Place): boolean {
        return this.remove(this._places, this._places.findIndex(p => samePlace(p, place)));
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
        if (this.hasFlow(flow)) return false;
        this._flows.push(flow);
        this._history.push(flow);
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

    /** Removes every place and flow. Keeps the name and color. */
    clear(): void {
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
        this.events.emit('change', this);
    }
}

// ---------- geometry ----------

/** 1 if a point is strictly inside a closed ring (even-odd rule), 0 if it is on the ring, -1 if outside. */
function ringSide(pt: LonLat, ring: number[][]): -1 | 0 | 1 {
    const [x, y] = pt;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        const onLine = (xj - xi) * (y - yi) === (yj - yi) * (x - xi);
        if (onLine && x >= Math.min(xi, xj) && x <= Math.max(xi, xj) && y >= Math.min(yi, yj) && y <= Math.max(yi, yj)) return 0;
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside ? 1 : -1;
}

/**
 * Whether a point is inside a closed ring (even-odd rule). Points on the ring count as inside, as with
 * `ST_Covers` in `autk-db`'s `selectionSql`, so a drawn region selects the same points in both.
 */
export function pointInRing(pt: LonLat, ring: number[][]): boolean {
    return ringSide(pt, ring) >= 0;
}

/**
 * Whether a point is inside a GeoJSON Polygon or MultiPolygon. Points in a hole are outside, but points on any
 * ring, a hole's included, are inside (the `ST_Covers` rule). Other geometries contain nothing.
 */
export function pointInGeometry(pt: LonLat, geometry: { type: string; coordinates?: unknown }): boolean {
    const inPolygon = (rings: number[][][]) => pointInRing(pt, rings[0]) && !rings.slice(1).some(r => ringSide(pt, r) > 0);
    if (geometry.type === 'Polygon') return inPolygon(geometry.coordinates as number[][][]);
    if (geometry.type === 'MultiPolygon') return (geometry.coordinates as number[][][][]).some(inPolygon);
    return false;
}

