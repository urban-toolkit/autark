import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { NamedSelection, pointInRing } from '@urban-toolkit/autk-core';
import type { LonLat, Place, Ring } from '@urban-toolkit/autk-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadDb } from '../../../../src/duckdb-node';
import { regionPredicate, selectionSql } from '../../../../src/selection-sql';
import type { TableLayout } from '../../../../src/selection-sql';

const square: Ring = [[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]];
const zone = (id: number): Place => ({ kind: 'feature', layer: 'zones', id });
const trips: TableLayout = {
    pickup: { location: ['px', 'py'], links: { zones: 'pu_zone' } },
    dropoff: { location: ['dx', 'dy'], links: { zones: 'do_zone' } },
};

function selection(build: (s: NamedSelection) => void): NamedSelection {
    const s = new NamedSelection('a', '#000');
    build(s);
    return s;
}

describe('selectionSql', () => {
    it('turns feature places into link-column tests and regions into point-in-polygon tests', () => {
        const sql = selectionSql(selection(s => {
            s.addPlace(zone(1));
            s.addPlace(zone(3));
            s.addPlace(zone(1));
            s.addPlace({ kind: 'region', ring: square });
        }), trips, { at: ['pickup'] });
        expect(sql).toContain('"pu_zone" IN (1, 3)');
        expect(sql).toContain('"px" BETWEEN 0 AND 2');
        expect(sql).toContain('ST_Covers');
    });

    it('reads either end with several names, and flows with a start and an end', () => {
        const sql = selectionSql(selection(s => {
            s.addPlace(zone(1));
            s.addFlow({ from: zone(1), to: { kind: 'region', ring: square }, a: [0, 0], b: [1, 1] });
        }), trips, { at: ['pickup', 'dropoff'], flow: ['pickup', 'dropoff'] });
        expect(sql).toContain('"do_zone" IN (1)');
        expect(sql).toMatch(/"pu_zone" IN \(1\) AND .*"dx" BETWEEN/s);
    });

    it('lets the page write regions, and works without location columns for features', () => {
        const ids: TableLayout = { pickup: { links: { zones: 'pu_zone' } } };
        expect(selectionSql(selection(s => s.addPlace(zone(4))), ids, { at: ['pickup'] })).toBe('"pu_zone" IN (4)');
        const region = selection(s => s.addPlace({ kind: 'region', ring: square }));
        expect(selectionSql(region, ids, { at: ['pickup'], region: (_ring, at) => `id IN (SELECT id FROM in_${at})` }))
            .toBe('(id IN (SELECT id FROM in_pickup))');
        expect(() => selectionSql(region, ids, { at: ['pickup'] })).toThrow(/no location or geometry columns/);
    });

    it('supports string feature ids, geometry columns with CRS projection, and rejects invalid layouts or self-intersecting rings', () => {
        expect(selectionSql(new NamedSelection('a', '#000'), trips, { at: ['pickup'], flow: ['pickup', 'dropoff'] })).toBe('false');
        // Empty selection must still validate unknown layout keys.
        expect(() => selectionSql(new NamedSelection('a', '#000'), trips, { at: ['typo'] })).toThrow(/no place called "typo"/);
        expect(() => selectionSql(new NamedSelection('a', '#000'), trips, { flow: ['pickup', 'typo'] })).toThrow(/no place called "typo"/);

        expect(() => selectionSql(selection(s => s.addPlace(zone(1))), trips, { at: ['start'] })).toThrow(/no place called "start"/);
        expect(() => selectionSql(selection(s => s.addPlace({ kind: 'feature', layer: 'other', id: 1 })), trips, { at: ['pickup'] }))
            .toThrow(/linked to layer "other"/);

        // String feature ids are safely SQL-quoted.
        const strIds = selection(s => {
            s.addPlace({ kind: 'feature', layer: 'zones', id: 'MN01' });
            s.addPlace({ kind: 'feature', layer: 'zones', id: "O'Hare" });
        });
        expect(selectionSql(strIds, trips, { at: ['pickup'] })).toBe(`"pu_zone" IN ('MN01', 'O''Hare')`);

        // Geometry column defaults to workspace CRS (EPSG:3395) and projects the WGS84 ring.
        const geomLayout: TableLayout = { feature: { geometry: 'geometry' } };
        const geomSql = selectionSql(selection(s => s.addPlace({ kind: 'region', ring: square })), geomLayout, { at: ['feature'] });
        expect(geomSql).toContain('ST_Intersects("geometry", ST_MakeEnvelope(');
        expect(geomSql).toContain('ST_Covers(ST_GeomFromText(\'POLYGON((');

        // Unclosed and self-intersecting rings are rejected.
        expect(() => regionPredicate([[0, 0], [1, 1]], ['px', 'py'])).toThrow(/closed ring/);
        expect(() => regionPredicate([[0, 0], [2, 0], [2, 2], [0, 2]], ['px', 'py'])).toThrow(/last point must equal its first/);
        const bowtie: Ring = [[0, 0], [2, 2], [2, 0], [0, 2], [0, 0]];
        expect(() => regionPredicate(bowtie, ['px', 'py'])).toThrow(/self-intersect/i);
    });
});

describe('selectionSql in DuckDB', () => {
    let db: AsyncDuckDB;
    let conn: AsyncDuckDBConnection;
    beforeAll(async () => {
        db = await loadDb();
        conn = await db.connect();
        await conn.query('INSTALL spatial; LOAD spatial;');
        // Trip 1 starts in zone 1 inside the square; trip 2 starts in zone 2 outside it and ends in zone 1;
        // trip 3 goes from zone 1 to a point inside the square; trip 4 starts in zone 2 and ends in zone 99.
        await conn.query(`CREATE TABLE trips AS SELECT * FROM (VALUES
            (1, 1, 2, 1.0, 1.0, 5.0, 5.0),
            (2, 2, 1, 5.0, 5.0, 9.0, 9.0),
            (3, 1, 3, 9.0, 9.0, 1.5, 0.5),
            (4, 2, 99, 5.0, 5.0, 9.0, 9.0)) t(id, pu_zone, do_zone, px, py, dx, dy)`);
    }, 120_000);
    afterAll(async () => { await conn?.close(); await db?.terminate(); });

    const ids = async (where: string, from = 'trips') => (await conn.query(`SELECT id FROM ${from} WHERE ${where} ORDER BY id`))
        .toArray().map(row => Number(row.id));

    it('selects the rows the selection describes', async () => {
        const inSquare = selection(s => s.addPlace({ kind: 'region', ring: square }));
        expect(await ids(selectionSql(inSquare, trips, { at: ['pickup'] }))).toEqual([1]);
        expect(await ids(selectionSql(inSquare, trips, { at: ['pickup', 'dropoff'] }))).toEqual([1, 3]);
        const zoneOne = selection(s => s.addPlace(zone(1)));
        expect(await ids(selectionSql(zoneOne, trips, { at: ['dropoff'] }))).toEqual([2]);
        const flow = selection(s => s.addFlow({ from: zone(1), to: { kind: 'region', ring: square }, a: [0, 0], b: [1, 1] }));
        expect(await ids(selectionSql(flow, trips, { flow: ['pickup', 'dropoff'] }))).toEqual([3]);
        expect(await ids(selectionSql(new NamedSelection('a', '#000'), trips, { at: ['pickup'] }))).toEqual([]);
    });

    it('keeps a page region condition with OR inside a flow', async () => {
        // The region stands for zones 1 and 2 at the start; the flow must still end in zone 1.
        const flow = selection(s => s.addFlow({ from: { kind: 'region', ring: square }, to: zone(1), a: [0, 0], b: [1, 1] }));
        const where = selectionSql(flow, trips, { flow: ['pickup', 'dropoff'], region: () => '"pu_zone" = 1 OR "pu_zone" = 2' });
        expect(await ids(where)).toEqual([2]);   // not trip 4, from zone 2 to zone 99
    });

    it('reads a reserved column name, and a column name cannot add SQL', async () => {
        const reserved: TableLayout = { dropoff: { links: { zones: 'do' } } };
        const zoneOne = selection(s => s.addPlace(zone(1)));
        expect(await ids(selectionSql(zoneOne, reserved, { at: ['dropoff'] }), '(SELECT *, do_zone AS "do" FROM trips)')).toEqual([2]);
        const sneaky: TableLayout = { pickup: { links: { zones: 'pu_zone IN (1) OR 1 = 1 OR pu_zone' } } };
        await expect(ids(selectionSql(zoneOne, sneaky, { at: ['pickup'] }))).rejects.toThrow(/not found|does not exist/i);
    });

    it('agrees with pointInRing in autk-core on the boundary', async () => {
        const points: LonLat[] = [[1, 1], [0, 1], [2, 1], [1, 0], [1, 2], [0, 0], [2, 2], [-0.001, 1], [1, 2.001], [3, 3]];
        await conn.query(`CREATE TABLE pts AS SELECT * FROM (VALUES ${points.map(([x, y], i) => `(${i}, ${x}, ${y})`).join(', ')}) t(id, px, py)`);
        const inside = await ids(selectionSql(selection(s => s.addPlace({ kind: 'region', ring: square })), trips, { at: ['pickup'] }), 'pts');
        expect(inside).toEqual(points.flatMap((pt, i) => (pointInRing(pt, square) ? [i] : [])));
        expect(inside).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });
});
