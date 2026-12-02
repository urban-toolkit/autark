/**
 * @module SelectionSql
 * Turns a `NamedSelection` from `autk-core` into a SQL condition on a table's rows.
 *
 * A **table layout**, declared once per table, says where its rows are: for each named place of a row (such as a
 * taxi trip's `pickup` and `dropoff`), either scalar longitude/latitude columns (`location`), a DuckDB `GEOMETRY`
 * column (`geometry`, with optional `crs`), and/or the columns that hold the id of a layer's feature the row is
 * linked to (`links`). `selectionSql` then writes the condition for the rows a selection picks, to use in a query
 * with `AutkDb.rawQuery`.
 *
 * Region tests use the spatial extension that `AutkDb.init()` loads.
 *
 * @example
 * const trips: TableLayout = {
 *     pickup:  { location: ['px', 'py'], links: { zones: 'pu_zone' } },
 *     dropoff: { location: ['dx', 'dy'], links: { zones: 'do_zone' } },
 * };
 * const where = selectionSql(downtown, trips, { at: ['pickup'] });
 * await db.rawQuery({ query: `SELECT hour, count(*) AS n FROM trips WHERE ${where} GROUP BY hour`, output: { type: 'RETURN_OBJECT' } });
 */
import { DEFAULT_WORKSPACE_CRS, lonLatToCrs } from '@urban-toolkit/autk-core';
import type { NamedSelection, Place, Ring } from '@urban-toolkit/autk-core';
import { quoteSqlIdentifier, quoteSqlLiteral } from './utils';

/**
 * Where one named place of a row is, such as a taxi trip's pickup.
 * - `location` holds scalar `[x, y]` columns (default CRS `'EPSG:4326'`).
 * - `geometry` holds a DuckDB `GEOMETRY` column (default CRS {@link DEFAULT_WORKSPACE_CRS}).
 * - `crs` overrides the coordinate system of `location` or `geometry` when transforming WGS84 region rings.
 * - `links` maps a layer name to the column holding the id of that layer's feature the row belongs to.
 */
export interface PlaceColumns {
    location?: [lon: string, lat: string];
    geometry?: string;
    crs?: string;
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
     * `columns` holds the layout's names as given. The result is parenthesized.
     */
    region?: (ring: Ring, at: string, columns: PlaceColumns) => string;
}

function finite(value: number, what: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`selectionSql: ${what} must be a finite number, got ${value}.`);
    }
    return value;
}

function formatFeatureId(id: string | number, layer: string): string {
    if (typeof id === 'number') {
        return String(finite(id, `the id of a "${layer}" feature`));
    }
    if (typeof id === 'string' && id.length > 0) {
        return quoteSqlLiteral(id);
    }
    throw new Error(`selectionSql: the id of a "${layer}" feature must be a finite number or non-empty string.`);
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

    if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
        return true;
    }
    if (o1 === 0 && onSegment(ax, ay, bx, by, cx, cy)) return true;
    if (o2 === 0 && onSegment(ax, ay, bx, by, dx, dy)) return true;
    if (o3 === 0 && onSegment(cx, cy, dx, dy, ax, ay)) return true;
    if (o4 === 0 && onSegment(cx, cy, dx, dy, bx, by)) return true;
    return false;
}

function hasSelfIntersection(xs: number[], ys: number[]): boolean {
    const edgeCount = xs.length - 1;
    for (let i = 0; i < edgeCount; i++) {
        for (let j = i + 2; j < edgeCount; j++) {
            // Skip the closing edge adjacent to edge 0.
            if (i === 0 && j === edgeCount - 1) continue;
            if (segmentsIntersect(xs[i], ys[i], xs[i + 1], ys[i + 1], xs[j], ys[j], xs[j + 1], ys[j + 1])) {
                return true;
            }
        }
    }
    return false;
}

function validateAndProjectRing(ring: Ring, targetCrs: string): { xs: number[]; ys: number[]; minX: number; maxX: number; minY: number; maxY: number } {
    if (ring.length < 4) throw new Error('selectionSql: a region needs a closed ring of at least four points.');
    const rawXs: number[] = new Array(ring.length);
    const rawYs: number[] = new Array(ring.length);
    for (let i = 0; i < ring.length; i++) {
        rawXs[i] = finite(ring[i][0], 'a region longitude');
        rawYs[i] = finite(ring[i][1], 'a region latitude');
    }
    if (rawXs[0] !== rawXs[rawXs.length - 1] || rawYs[0] !== rawYs[rawYs.length - 1]) {
        throw new Error('selectionSql: a region needs a closed ring: its last point must equal its first.');
    }
    if (hasSelfIntersection(rawXs, rawYs)) {
        throw new Error('selectionSql: a region ring must not self-intersect.');
    }

    const needsTransform = targetCrs !== 'EPSG:4326';
    const xs: number[] = new Array(ring.length);
    const ys: number[] = new Array(ring.length);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < ring.length; i++) {
        const [x, y] = needsTransform ? lonLatToCrs(targetCrs, rawXs[i], rawYs[i]) : [rawXs[i], rawYs[i]];
        xs[i] = finite(x, 'a projected region x coordinate');
        ys[i] = finite(y, 'a projected region y coordinate');
        if (xs[i] < minX) minX = xs[i];
        if (xs[i] > maxX) maxX = xs[i];
        if (ys[i] < minY) minY = ys[i];
        if (ys[i] > maxY) maxY = ys[i];
    }
    return { xs, ys, minX, maxX, minY, maxY };
}

/**
 * The condition "the point/geometry in these columns is inside this ring": the bounding box first (cheap), then the
 * exact `ST_Covers` test. A point on the ring counts as inside (`ST_Covers`), as with `pointInRing` in `autk-core`.
 *
 * Pass a `[lon, lat]` column tuple for scalar point columns (default CRS `'EPSG:4326'`) or a single DuckDB `GEOMETRY`
 * column name (default CRS {@link DEFAULT_WORKSPACE_CRS}). Supply `crs` to transform the WGS84 ring into another CRS.
 *
 * @throws If the ring has fewer than four points, is not closed, self-intersects, or has non-finite coordinates.
 */
export function regionPredicate(ring: Ring, target: [lon: string, lat: string] | string, crs?: string): string {
    const isGeometryColumn = typeof target === 'string';
    const targetCrs = crs ?? (isGeometryColumn ? DEFAULT_WORKSPACE_CRS : 'EPSG:4326');
    const { xs, ys, minX, maxX, minY, maxY } = validateAndProjectRing(ring, targetCrs);
    const coords = new Array<string>(xs.length);
    for (let i = 0; i < xs.length; i++) {
        coords[i] = `${xs[i]} ${ys[i]}`;
    }
    const wkt = `POLYGON((${coords.join(', ')}))`;

    if (isGeometryColumn) {
        const geom = quoteSqlIdentifier(target);
        return `ST_Intersects(${geom}, ST_MakeEnvelope(${minX}, ${minY}, ${maxX}, ${maxY}))`
            + ` AND ST_Covers(ST_GeomFromText('${wkt}'), ${geom})`;
    }

    const [lon, lat] = [quoteSqlIdentifier(target[0]), quoteSqlIdentifier(target[1])];
    return `${lon} BETWEEN ${minX} AND ${maxX} AND ${lat} BETWEEN ${minY} AND ${maxY}`
        + ` AND ST_Covers(ST_GeomFromText('${wkt}'), ST_Point(${lon}, ${lat}))`;
}

const any = (terms: string[]): string => (terms.length > 1 ? `(${terms.join(' OR ')})` : terms[0]);

function resolvePlaceColumns(layout: TableLayout, at: string): PlaceColumns {
    const columns = layout[at];
    if (!columns) throw new Error(`selectionSql: the table layout has no place called "${at}".`);
    return columns;
}

/** The condition for a row to be in any of `places` at the place named `at`. */
function placesSql(places: readonly Place[], layout: TableLayout, at: string, region: NonNullable<SelectionSqlOptions['region']>): string {
    const columns = resolvePlaceColumns(layout, at);
    const regionTerms: string[] = [];
    const byLayer = new Map<string, string[]>();
    for (const place of places) {
        if (place.kind === 'feature') {
            const formatted = formatFeatureId(place.id, place.layer);
            let list = byLayer.get(place.layer);
            if (!list) {
                list = [];
                byLayer.set(place.layer, list);
            }
            list.push(formatted);
        } else {
            // Parenthesized, so that a page's `a OR b` cannot leak out of a flow's `AND`.
            regionTerms.push(`(${region(place.ring, at, columns)})`);
        }
    }
    const featureTerms: string[] = [];
    for (const [layer, ids] of byLayer) {
        const column = columns.links?.[layer];
        if (!column) throw new Error(`selectionSql: place "${at}" has no column linked to layer "${layer}".`);
        featureTerms.push(`${quoteSqlIdentifier(column)} IN (${[...new Set(ids)].join(', ')})`);
    }
    return any([...featureTerms, ...regionTerms]);
}

/**
 * The SQL condition (without `WHERE`) for the rows a selection picks: those with a place in the selection at any
 * of `at`, or with a flow of the selection from its start to its end. A selection that picks nothing gives `false`.
 *
 * Each column name in the layout is quoted as a DuckDB identifier, so reserved words such as `do` work and a name
 * cannot inject SQL. Feature ids may be finite numbers or non-empty strings.
 *
 * @throws If a name in `at` or `flow` is not in the layout, a feature's layer has no link column there, a region
 * is asked of a place without `location` or `geometry` columns (unless `region` writes it), or a region's ring
 * is unclosed, non-finite, or self-intersecting.
 */
export function selectionSql(selection: NamedSelection, layout: TableLayout, options: SelectionSqlOptions): string {
    // Validate layout keys even when the selection is empty so typos fail consistently.
    if (options.at) {
        for (const at of options.at) resolvePlaceColumns(layout, at);
    }
    if (options.flow) {
        resolvePlaceColumns(layout, options.flow[0]);
        resolvePlaceColumns(layout, options.flow[1]);
    }

    const region = options.region ?? ((ring, at, columns) => {
        if (columns.location) return regionPredicate(ring, columns.location, columns.crs);
        if (columns.geometry) return regionPredicate(ring, columns.geometry, columns.crs);
        throw new Error(`selectionSql: place "${at}" has no location or geometry columns for a region.`);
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
