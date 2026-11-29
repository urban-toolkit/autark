/**
 * @module SelectionSql
 * Turns a `NamedSelection` from `autk-core` into a SQL condition on a table's rows.
 *
 * A **table layout**, declared once per table, says where its rows are: for each named place of a row (such as a
 * taxi trip's `pickup` and `dropoff`), the columns of its longitude and latitude, and the columns that already hold
 * the id of the feature of some layer the row is in (a precomputed join, such as `pu_zone`). `selectionSql` then
 * writes the condition for the rows a selection picks, to use in the page's own query with `AutkDb.rawQuery`.
 *
 * Region tests use the spatial extension that `AutkDb.init()` loads. Rows are points: a row whose place is a line
 * or polygon needs a link column or a query of its own.
 *
 * @example
 * const trips: TableLayout = {
 *     pickup:  { location: ['px', 'py'], links: { zones: 'pu_zone' } },
 *     dropoff: { location: ['dx', 'dy'], links: { zones: 'do_zone' } },
 * };
 * const where = selectionSql(downtown, trips, { at: ['pickup'] });
 * await db.rawQuery({ query: `SELECT hour, count(*) AS n FROM trips WHERE ${where} GROUP BY hour`, output: { type: 'RETURN_OBJECT' } });
 */
import type { NamedSelection, Place, Ring } from '@urban-toolkit/autk-core';

/**
 * Where one named place of a row is, such as a taxi trip's pickup. `location` holds its longitude and latitude
 * columns, for regions; `links` maps the name of a layer to the column holding the id of that layer's feature the
 * row is in, for feature places.
 */
export interface PlaceColumns {
    location?: [lon: string, lat: string];
    links?: Record<string, string>;
}

/** The places of a table's rows, by name: `{ pickup: ..., dropoff: ... }`. */
export type TableLayout = Record<string, PlaceColumns>;

/** What `selectionSql` reads from the selection. */
export interface SelectionSqlOptions {
    /** Names (keys of the layout) where a row must be in the selection's places; with several, in any of them. */
    at?: string[];
    /** Names of a flow's start and end, to include the selection's flows: `['pickup', 'dropoff']`. */
    flow?: [from: string, to: string];
    /**
     * Writes the condition for a region instead of `regionPredicate`. A page that asks about the same region many
     * times can compute its rows once into a table and return `trip_id IN (SELECT trip_id FROM that_table)`.
     * `columns` holds the layout's names as given; quote them with `sqlIdentifier`. The result is parenthesized.
     */
    region?: (ring: Ring, at: string, columns: PlaceColumns) => string;
}

/** A column name as a quoted SQL identifier: `pu_zone` becomes `"pu_zone"`, and a `"` inside is doubled. */
export function sqlIdentifier(name: string): string {
    if (!name) throw new Error('selectionSql: a column name must be a nonempty string.');
    return `"${name.replace(/"/g, '""')}"`;
}

function finite(value: number, what: string): number {
    if (!Number.isFinite(value)) throw new Error(`selectionSql: ${what} must be a finite number, got ${value}.`);
    return value;
}

/**
 * The condition "the point in these columns is inside this ring": the bounding box first (cheap), then the exact
 * test. A point on the ring counts as inside (`ST_Covers`), as with `pointInRing` in `autk-core`.
 *
 * @throws If the ring has fewer than four points, is not closed (the last point equals the first), or has a
 * coordinate that is not a finite number.
 */
export function regionPredicate(ring: Ring, location: [lon: string, lat: string]): string {
    if (ring.length < 4) throw new Error('selectionSql: a region needs a closed ring of at least four points.');
    const xs = ring.map(p => finite(p[0], 'a region longitude'));
    const ys = ring.map(p => finite(p[1], 'a region latitude'));
    if (xs[0] !== xs[xs.length - 1] || ys[0] !== ys[ys.length - 1]) {
        throw new Error('selectionSql: a region needs a closed ring: its last point must equal its first.');
    }
    const [lon, lat] = location.map(sqlIdentifier);
    const wkt = `POLYGON((${ring.map((_, i) => `${xs[i]} ${ys[i]}`).join(', ')}))`;
    return `${lon} BETWEEN ${Math.min(...xs)} AND ${Math.max(...xs)} AND ${lat} BETWEEN ${Math.min(...ys)} AND ${Math.max(...ys)}`
        + ` AND ST_Covers(ST_GeomFromText('${wkt}'), ST_Point(${lon}, ${lat}))`;
}

const any = (terms: string[]): string => (terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0]);

/** The condition for a row to be in any of `places` at the place named `at`. */
function placesSql(places: readonly Place[], layout: TableLayout, at: string, region: NonNullable<SelectionSqlOptions['region']>): string {
    const columns = layout[at];
    if (!columns) throw new Error(`selectionSql: the table layout has no place called "${at}".`);
    const terms: string[] = [];
    const byLayer = new Map<string, number[]>();
    for (const place of places) {
        if (place.kind === 'feature') {
            byLayer.set(place.layer, [...(byLayer.get(place.layer) ?? []), finite(place.id, `the id of a "${place.layer}" feature`)]);
        } else {
            // Parenthesized, so that a page's `a OR b` cannot leak out of a flow's `AND`.
            terms.push(`(${region(place.ring, at, columns)})`);
        }
    }
    for (const [layer, ids] of byLayer) {
        const column = columns.links?.[layer];
        if (!column) throw new Error(`selectionSql: place "${at}" has no column linked to layer "${layer}".`);
        terms.unshift(`${sqlIdentifier(column)} IN (${[...new Set(ids)].join(', ')})`);
    }
    return any(terms);
}

/**
 * The SQL condition (without `WHERE`) for the rows a selection picks: those with a place in the selection at any
 * of `at`, or with a flow of the selection from its start to its end. A selection that picks nothing gives `false`.
 *
 * Each column name in the layout is one column, quoted as an identifier (`sqlIdentifier`), so reserved words such
 * as `do` work and a name cannot add SQL. To read a column of a joined table, select it under a plain name first.
 * Ids and coordinates are checked to be finite numbers.
 *
 * @throws If a name in `at` or `flow` is not in the layout, a feature's layer has no link column there, or a region
 * is asked of a place without location columns (unless `region` writes it), or a region's ring is not closed.
 */
export function selectionSql(selection: NamedSelection, layout: TableLayout, options: SelectionSqlOptions): string {
    const region = options.region ?? ((ring, at, columns) => {
        if (!columns.location) throw new Error(`selectionSql: place "${at}" has no location columns for a region.`);
        return regionPredicate(ring, columns.location);
    });
    const parts: string[] = [];
    if (selection.places.length && options.at?.length) {
        parts.push(any(options.at.map(at => placesSql(selection.places, layout, at, region))));
    }
    if (options.flow) {
        const [from, to] = options.flow;
        for (const f of selection.flows) {
            parts.push(`(${placesSql([f.from], layout, from, region)} AND ${placesSql([f.to], layout, to, region)})`);
        }
    }
    return parts.length ? any(parts) : 'false';
}
