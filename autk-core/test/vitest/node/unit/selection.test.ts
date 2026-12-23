import type { Geometry } from 'geojson';
import { describe, expect, it } from 'vitest';

import { NamedSelection, SelectionEvent, placeKey, pointInGeometry, pointInRing, ringKey, samePlace } from '../../../../src/selection';
import type { Place, Ring } from '../../../../src/selection';

const square: Ring = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
const hood = (id: number): Place => ({ kind: 'feature', layer: 'hoods', id });

function watched(name = 'a', color = '#000') {
    const selection = new NamedSelection(name, color);
    const log = { changes: 0 };
    selection.events.on('change', s => {
        expect(s).toBe(selection);
        log.changes++;
    });
    return { selection, log };
}

describe('NamedSelection', () => {
    it('adds, removes and undoes in order, and reports every change', () => {
        const { selection: s, log } = watched();
        s.addPlace(hood(1));
        s.addPlace({ kind: 'region', ring: square });
        s.addFlow({ from: hood(1), to: hood(2), a: [0, 0], b: [1, 1] });
        expect(s.isEmpty).toBe(false);
        expect(s.undo()).toBe(true);                 // the flow
        expect(s.flows).toHaveLength(0);
        expect(s.removePlace(hood(1))).toBe(true);   // out of order
        expect(s.undo()).toBe(true);                 // the region: the hood is gone from the history too
        expect(s.isEmpty).toBe(true);
        expect(s.undo()).toBe(false);
        expect(log.changes).toBe(6);
    });

    it('removes a flow by its places and forgets it for undo', () => {
        const { selection: s, log } = watched();
        s.addPlace(hood(1));
        s.addFlow({ from: hood(1), to: hood(2), a: [0, 0], b: [1, 1] });
        s.addFlow({ from: hood(2), to: hood(1), a: [1, 1], b: [0, 0] });
        expect(s.removeFlow({ from: hood(3), to: hood(1) })).toBe(false);
        expect(s.removeFlow({ from: hood(1), to: hood(2) })).toBe(true);
        expect(s.flows.map(f => placeKey(f.from))).toEqual(['fhoods:2']);
        s.undo();                                    // the second flow
        s.undo();                                    // the place, not the removed flow
        expect(s.isEmpty).toBe(true);
        expect(log.changes).toBe(6);
    });

    it('ignores a repeated place or flow, so removal and undo stay in order', () => {
        const { selection: s, log } = watched();
        const a = hood(1);
        expect(s.addPlace(a)).toBe(true);
        expect(s.addPlace(hood(2))).toBe(true);
        expect(s.addPlace(a)).toBe(false);           // the same object
        expect(s.addPlace(hood(1))).toBe(false);     // an equal place
        expect(s.addFlow({ from: a, to: hood(2), a: [0, 0], b: [1, 1] })).toBe(true);
        expect(s.addFlow({ from: hood(1), to: hood(2), a: [5, 5], b: [6, 6] })).toBe(false);
        expect([s.places.length, s.flows.length, log.changes]).toEqual([2, 1, 3]);
        expect(s.removePlace(a)).toBe(true);
        expect(s.hasPlace(a)).toBe(false);
        s.undo();                                    // the flow
        s.undo();                                    // hood 2, the last entry still there
        expect([s.isEmpty, s.undo(), log.changes]).toEqual([true, false, 6]);
    });

    it('reports a new name or color, but not the same one', () => {
        const { selection: s, log } = watched('Downtown', '#1f77b4');
        s.name = 'Downtown';
        s.color = '#1f77b4';
        expect(log.changes).toBe(0);
        s.name = 'Midtown';
        s.color = '#ff7f0e';
        expect([s.name, s.color, log.changes]).toEqual(['Midtown', '#ff7f0e', 2]);
    });

    it('clears places, flows and history, keeps its name and color, and is a no-op when already empty', () => {
        const { selection: s, log } = watched('Downtown', '#1f77b4');
        s.clear();
        expect(log.changes).toBe(0);
        s.addPlace(hood(1));
        s.addFlow({ from: hood(1), to: hood(2), a: [0, 0], b: [1, 1] });
        s.clear();
        expect([s.isEmpty, s.undo(), s.name, s.color, log.changes]).toEqual([true, false, 'Downtown', '#1f77b4', 3]);
        s.clear();
        expect(log.changes).toBe(3);
    });

    it('supports string and numeric feature ids, clones inputs, validates coordinates, and emits SelectionEvent.CHANGE', () => {
        const s = new NamedSelection('Zones', '#2ca02c');
        let events = 0;
        s.events.on(SelectionEvent.CHANGE, () => { events++; });

        expect(s.addPlace({ kind: 'feature', layer: 'osm', id: 'way/123' })).toBe(true);
        expect(s.hasPlace({ kind: 'feature', layer: 'osm', id: 'way/123' })).toBe(true);
        expect(s.addPlace({ kind: 'feature', layer: 'osm', id: 123 })).toBe(true);
        expect(samePlace(
            { kind: 'feature', layer: 'osm', id: '123' },
            { kind: 'feature', layer: 'osm', id: 123 },
        )).toBe(false);

        const ring: Ring = [[0, 0], [1, 0], [1, 1], [0, 0]];
        s.addPlace({ kind: 'region', ring });
        ring[0][0] = 999; // Mutating caller array must not corrupt stored ring.
        expect(s.hasPlace({ kind: 'region', ring: [[0, 0], [1, 0], [1, 1], [0, 0]] })).toBe(true);
        expect(events).toBe(3);

        expect(() => s.addPlace({ kind: 'region', ring: [[NaN, 0], [1, 0], [1, 1], [NaN, 0]] })).toThrow(/finite/i);
        expect(() => s.addPlace({ kind: 'feature', layer: '', id: 1 })).toThrow(/non-empty/i);
        expect(() => s.addPlace({ kind: 'feature', layer: 'zones', id: '' })).toThrow(/non-empty/i);
        expect(() => s.addPlace({ kind: 'feature', layer: 'zones', id: NaN })).toThrow(/finite/i);
    });

    it('moves a region and updates connected flow endpoints and anchors atomically', () => {
        const { selection: s, log } = watched('Flow', '#126a82');
        const dest: Ring = [[10, 10], [12, 10], [12, 12], [10, 12], [10, 10]];
        s.addPlace({ kind: 'region', ring: square });
        s.addPlace({ kind: 'region', ring: dest });
        s.addFlow({
            from: { kind: 'region', ring: square },
            to: { kind: 'region', ring: dest },
            a: [1, 1],
            b: [11, 11],
        });
        expect(log.changes).toBe(3);

        expect(s.moveRegion(square, [0, 0])).toBe(false);
        expect(log.changes).toBe(3);
        expect(() => s.moveRegion(square, [NaN, 1])).toThrow(/finite/i);

        expect(s.moveRegion(square, [0.5, -0.25])).toBe(true);
        expect(log.changes).toBe(4);
        const moved = s.places[0];
        expect(moved.kind).toBe('region');
        if (moved.kind === 'region') {
            expect(moved.ring[0]).toEqual([0.5, -0.25]);
            expect(moved.ring[2]).toEqual([2.5, 1.75]);
        }
        expect(s.flows[0].a).toEqual([1.5, 0.75]);
        expect(s.flows[0].b).toEqual([11, 11]);
        expect(samePlace(s.flows[0].from, moved)).toBe(true);
        expect(samePlace(s.flows[0].to, s.places[1])).toBe(true);

        // Also shifts flow-only selections referencing the same ring.
        const flowOnly = new NamedSelection('Flow only', '#ad501f');
        flowOnly.addFlow({
            from: { kind: 'region', ring: dest },
            to: { kind: 'region', ring: square },
            a: [11, 11],
            b: [1, 1],
        });
        expect(flowOnly.moveRegion(dest, [1, 2])).toBe(true);
        expect(flowOnly.flows[0].a).toEqual([12, 13]);
        expect(flowOnly.flows[0].b).toEqual([1, 1]);
        expect(flowOnly.flows[0].from.kind).toBe('region');
        if (flowOnly.flows[0].from.kind === 'region') {
            expect(flowOnly.flows[0].from.ring[0]).toEqual([11, 12]);
        }
    });

    it('optionally cascades flow removal when deleting a place', () => {
        const { selection: s, log } = watched();
        const dest: Ring = [[10, 10], [12, 10], [12, 12], [10, 12], [10, 10]];
        s.addPlace({ kind: 'region', ring: square });
        s.addPlace({ kind: 'region', ring: dest });
        s.addFlow({
            from: { kind: 'region', ring: square },
            to: { kind: 'region', ring: dest },
            a: [1, 1],
            b: [11, 11],
        });
        expect(s.removePlace({ kind: 'region', ring: square }, { cascadeFlows: true })).toBe(true);
        expect(s.places).toHaveLength(1);
        expect(s.flows).toHaveLength(0);
        expect(log.changes).toBe(4);
        expect(s.undo()).toBe(true);
        expect(s.isEmpty).toBe(true);
    });
});

describe('place keys', () => {
    it('match equal features and equal rings only', () => {
        expect(samePlace(hood(1), hood(1))).toBe(true);
        expect(samePlace(hood(1), hood(2))).toBe(false);
        expect(samePlace(hood(1), { kind: 'feature', layer: 'zones', id: 1 })).toBe(false);
        expect(samePlace({ kind: 'region', ring: square }, { kind: 'region', ring: square.map(([x, y]) => [x + 1e-9, y] as [number, number]) })).toBe(true);
        expect(ringKey(square)).not.toBe(ringKey(square.slice().reverse()));
    });
});

describe('pointInRing', () => {
    it('counts the ring itself as inside, like ST_Covers', () => {
        // autk-db/test/vitest/node/integration/selection-sql.test.ts checks the same points against DuckDB.
        for (const pt of [[1, 1], [0, 1], [2, 1], [1, 0], [1, 2], [0, 0], [2, 2]] as [number, number][]) {
            expect(pointInRing(pt, square), String(pt)).toBe(true);
        }
        for (const pt of [[-0.001, 1], [1, 2.001], [3, 3]] as [number, number][]) {
            expect(pointInRing(pt, square), String(pt)).toBe(false);
        }
        expect(pointInRing([1, 1], [[0, 0], [2, 2], [0, 2], [0, 0]])).toBe(true);   // on a diagonal edge
    });
});

describe('pointInGeometry', () => {
    it('handles holes, multipolygons, empty rings, GeometryCollection, and floating-point diagonal edges', () => {
        const donut: Geometry = { type: 'Polygon', coordinates: [square, [[0.5, 0.5], [1.5, 0.5], [1.5, 1.5], [0.5, 1.5], [0.5, 0.5]]] };
        expect(pointInGeometry([0.2, 0.2], donut)).toBe(true);
        expect(pointInGeometry([1, 1], donut)).toBe(false);
        expect(pointInGeometry([0.5, 1], donut)).toBe(true);    // on the hole's edge
        expect(pointInGeometry([1, 1], { type: 'MultiPolygon', coordinates: [[square]] })).toBe(true);
        expect(pointInGeometry([1, 1], { type: 'Point', coordinates: [1, 1] })).toBe(false);
        expect(pointInGeometry([1, 1], { type: 'Polygon', coordinates: [] })).toBe(false);
        expect(pointInGeometry([1, 1], {
            type: 'GeometryCollection',
            geometries: [{ type: 'Point', coordinates: [0, 0] }, { type: 'Polygon', coordinates: [square] }],
        })).toBe(true);
        expect(pointInGeometry([1, 1], null)).toBe(false);

        // Floating-point point on a diagonal geographic edge (exact === would fail due to rounding).
        const diag: Ring = [[-73.99, 40.71], [-73.96, 40.74], [-73.99, 40.74], [-73.99, 40.71]];
        const midOnDiag: [number, number] = [-73.99 + (0.03 / 3), 40.71 + (0.03 / 3)];
        expect(pointInRing(midOnDiag, diag)).toBe(true);
    });
});
