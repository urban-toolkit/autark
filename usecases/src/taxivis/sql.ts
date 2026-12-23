// Queries -> SQL over the `trips` table (schema: README.md, "Data"). The only file that knows the column names.
import { ringParam } from '@urban-toolkit/autk-ui';
import { parseFilter, ringKey } from '@urban-toolkit/autk-core';
import type { NamedSelection, Place, Ring } from '@urban-toolkit/autk-core';
import { filterSql, regionPredicate, selectionSql } from '@urban-toolkit/autk-db';
import type { TableLayout } from '@urban-toolkit/autk-db';
import { projectedColumns } from './proj';

export type Role = 'pickup' | 'dropoff' | 'both';

/**
 * One query: a `NamedSelection` (autk-core) of places and arrows, read as pickups, dropoffs or either end (`role`).
 * The map and drawing tools share the selection. TaxiVis applies one time filter to all queries.
 */
export interface Query {
  id: number;
  role: Role;
  /** Neighborhoods and drawn regions, and arrows between them. Its color is the query's color everywhere. */
  sel: NamedSelection;
  /** Attribute constraints (TaxiVis's "what"): only trips whose attribute lies in [min, max]. Keys are `ATTRS` keys. */
  ranges?: Ranges;
}

/** Ranges of attributes a query keeps, by `ATTRS` key. */
export type Ranges = Record<string, [number, number]>;

/** The layer that neighborhood places belong to. */
export const NEIGHBORHOODS = 'neighborhoods';

/**
 * Where the rows of `trips` are in space, declared once: the pickup and
 * dropoff points, and the neighborhood each falls in (`pu_nbhd`, `do_nbhd`, found when the data was prepared). With this,
 * `selectionSql` can turn any selection into a condition on `trips`.
 */
export const TRIPS: TableLayout = {
  pickup: { location: ['px', 'py'], links: { [NEIGHBORHOODS]: 'pu_nbhd' } },
  dropoff: { location: ['dx', 'dy'], links: { [NEIGHBORHOODS]: 'do_nbhd' } },
};

/** The places of a trip a query reads, from its role. */
const placesOf = (role: Role): string[] => (role === 'both' ? ['pickup', 'dropoff'] : [role]);

export const isEmpty = (q: Query): boolean => q.sel.isEmpty;

/** A time window in seconds since 1970 of the dataset's wall clock (the data has no time zone, so it is read as UTC). */
export interface TimeWindow { start: number; end: number }

export const HOUR = 3600, DAY = 86400;

const pad = (n: number) => String(n).padStart(2, '0');
/** `TIMESTAMP '2013-01-08 00:00:00'` for a wall-clock second count. */
export const ts = (sec: number): string => {
  const d = new Date(sec * 1000);
  return `TIMESTAMP '${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}'`;
};


/** Name of the table holding the ids of the trips whose pickup (`pickup`) or dropoff (`dropoff`) is inside a drawn region. */
export const polyTable = (ring: Ring, at: string): string => `reg_${at === 'pickup' ? 'pu' : 'do'}_${ringKey(ring)}`;

/** The SELECT that fills that table. The test itself (`regionPredicate`) comes from autk-db. */
export const polyTableSelect = (ring: Ring, at: string): string => `SELECT id FROM trips WHERE ${regionPredicate(ring, TRIPS[at].location!)}`;

export const queryRing = ringParam({ digits: 5, separator: '/', requireClosed: true });

/**
 * Why a ring cannot be a region, or undefined when it can: autk-db refuses a ring that is open, crosses itself or has
 * fewer than four points, and would throw when the region is first queried.
 */
export function regionProblem(ring: Ring): string | undefined {
  try {
    regionPredicate(ring, TRIPS.pickup.location!);
    const rounded = queryRing.parse(queryRing.format(ring));
    if (!rounded) return 'Invalid region';
    regionPredicate(rounded, TRIPS.pickup.location!);
    return undefined;
  }
  catch (error) { return error instanceof Error ? error.message : String(error); }
}

/** Every region table a query needs, as [name, select]. */
export function neededTables(q: Query): [string, string][] {
  const out = new Map<string, string>();
  const need = (place: Place, at: string) => { if (place.kind === 'region') out.set(polyTable(place.ring, at), polyTableSelect(place.ring, at)); };
  for (const p of q.sel.places) for (const at of placesOf(q.role)) need(p, at);
  for (const f of q.sel.flows) { need(f.from, 'pickup'); need(f.to, 'dropoff'); }
  return [...out];
}

/**
 * The WHERE clause of a (non-empty) query: autk-core turns the selection into SQL for `trips`. A drawn region is tested against
 * the trips once, into a table (engine.ts), and every view then joins on that table, so the `region` option points at it.
 */
export const regionSql = (q: Query): string => selectionSql(q.sel, TRIPS, {
  at: placesOf(q.role),
  flow: ['pickup', 'dropoff'],
  region: (ring, at) => `id IN (SELECT id FROM ${polyTable(ring, at)})`,
});

export const windowSql = (w: TimeWindow): string => `pickup_t >= ${ts(w.start)} AND pickup_t < ${ts(w.end)}`;

/**
 * A recurrent selection: which weekdays (0 = Sunday, as DuckDB's `dayofweek`) and hours of the day count, inside the window.
 * Empty when everything is selected, so an unrestricted query carries no extra test.
 */
export interface Recurrence { days: boolean[]; hours: boolean[] }

export const cloneRec = (r: Recurrence): Recurrence => ({ days: [...r.days], hours: [...r.hours] });
export const isRecurrent = (r: Recurrence): boolean => !r.days.every(Boolean) || !r.hours.every(Boolean);

export function recurrentSql(r: Recurrence): string {
  const list = (a: boolean[]) => a.flatMap((on, i) => (on ? [i] : [])).join(', ');
  const parts: string[] = [];
  if (!r.days.every(Boolean)) parts.push(`dow IN (${list(r.days) || 'NULL'})`);
  if (!r.hours.every(Boolean)) parts.push(`"hour" IN (${list(r.hours) || 'NULL'})`);
  return parts.join(' AND ');
}

/** The window, and the recurrent selection inside it. */
export const timeSql = (w: TimeWindow, r: Recurrence): string => [windowSql(w), recurrentSql(r)].filter(Boolean).join(' AND ');

// Only direct columns are portable. Duration, fare per mile and fractional hour
// are expressions in display units and must never be quoted as column names.
const tripFields = { distance: 'number', fare: 'number', tip: 'number', passengers: 'number' } as const;

function inclusiveRange({ expr }: ScatterAxis, min: number, max: number): string {
  if (Object.prototype.hasOwnProperty.call(tripFields, expr)) {
    const filter = parseFilter({ op: 'range', field: expr, min, max }, tripFields, { nulls: 'sql' });
    return filterSql(filter, { [expr]: expr });
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) throw new RangeError('Invalid axis range');
  return `(${expr} BETWEEN ${min} AND ${max})`;
}

/** The attribute ranges of a query as a condition, or '' when it has none. */
export function rangeSql(r: Ranges | undefined): string {
  return Object.entries(r ?? {}).filter(([k]) => Object.prototype.hasOwnProperty.call(ATTRS, k))
    .map(([k, [lo, hi]]) => inclusiveRange(ATTRS[k], lo, hi)).join(' AND ');
}

/** Everything a query asks except time: its places and arrows, and its attribute ranges. */
export const querySql = (q: Query): string => [regionSql(q), rangeSql(q.ranges)].filter(Boolean).map(c => `(${c})`).join(' AND ');

/** `max` is the top of the scatter plot's axis; trips above it are left out of the plot. */
export interface Attr { label: string; expr: string; width: number; bins: number; max: number }
export const ATTRS: Record<string, Attr> = {
  duration: { label: 'Trip duration (minutes)', expr: 'duration / 60.0', width: 1, bins: 60, max: 120 },
  distance: { label: 'Trip distance (miles)', expr: 'distance', width: 0.5, bins: 40, max: 30 },
  fare: { label: 'Fare ($)', expr: 'fare', width: 2, bins: 40, max: 80 },
  tip: { label: 'Tip ($)', expr: 'tip', width: 0.5, bins: 30, max: 20 },
  // Trips shorter than 0.1 mile have no meaningful fare per mile, so they have none (NULL) and drop out of its views.
  fare_per_mile: { label: 'Fare per mile ($)', expr: 'CASE WHEN distance >= 0.1 THEN fare / distance END', width: 0.25, bins: 48, max: 12 },
  passengers: { label: 'Passengers', expr: 'passengers', width: 1, bins: 7, max: 6 },
};

/** What the time series shows per hour: the number of trips, or the mean of an attribute (`ATTRS` key). */
export type Measure = 'count' | string;

/**
 * Trips per hour, or the mean of an attribute per hour, over the whole dataset, for one filter. `t` is wall-clock seconds.
 * An hour with no trip (or no value of the attribute) is not returned.
 */
export const seriesSql = (where: string, measure: Measure = 'count'): string => {
  const a = measure === 'count' ? undefined : ATTRS[measure];
  const value = a ? `avg(${a.expr})` : 'count(*)';
  const has = a ? ` AND ${a.expr} IS NOT NULL` : '';
  return `SELECT epoch(time_bucket(INTERVAL 1 HOUR, pickup_t)) AS t, ${value} AS n FROM trips WHERE ${where}${has} GROUP BY t ORDER BY t`;
};

export const countSql = (where: string): string => `SELECT count(*) AS n FROM trips WHERE ${where}`;

const histogramBin = (a: Attr) => `greatest(0, least(floor(${a.expr} / ${a.width}), ${a.bins - 1}))`;

/** Counts per bin of an attribute, including values outside the plotted range in the first and last bins. */
export const histogramSql = (a: Attr, where: string): string =>
  `SELECT CAST(${histogramBin(a)} AS INTEGER) AS bin, count(*) AS n FROM trips WHERE ${where} AND ${a.expr} IS NOT NULL GROUP BY bin ORDER BY bin`;

export type HistogramBrush = [number, number];

/** Match the same bins the histogram draws, including the overflow bins. */
export const histogramBrushSql = (a: Attr, [lo, hi]: HistogramBrush): string =>
  `(${a.expr} IS NOT NULL AND ${histogramBin(a)} BETWEEN ${lo} AND ${hi})`;

/** Counts the requested trip endpoints in each neighborhood. A trip can contribute two endpoints. */
export const hoodCountSql = (where: string, role: Role): string => {
  const counts = (column: string) =>
    `SELECT ${column} AS h, count(*) AS n FROM trips WHERE ${where} AND ${column} > 0 GROUP BY h`;
  if (role === 'pickup') return counts('pu_nbhd');
  if (role === 'dropoff') return counts('do_nbhd');
  return `SELECT h, sum(n) AS n FROM (${counts('pu_nbhd')} UNION ALL ${counts('do_nbhd')}) GROUP BY h`;
};

/** The day (midnight, wall-clock seconds) a trip starts on. */
const DAY_OF = `epoch(date_trunc('day', pickup_t))`;

/** Trips per day and hour of the day (`d`, `h`), for small multiples split by day. */
export const dayProfileSql = (where: string): string =>
  `SELECT ${DAY_OF} AS d, "hour" AS h, count(*) AS n FROM trips WHERE ${where} GROUP BY d, h`;

/** Trips per hour of the day (`h`), for small multiples split by query. */
export const hourProfileSql = (where: string): string =>
  `SELECT "hour" AS h, count(*) AS n FROM trips WHERE ${where} GROUP BY h`;

/** The columns of an exported trip, in order. Times are written as text, as in the source. */
export const EXPORT_COLUMNS = ['id', 'pickup_t', 'dropoff_t', 'px', 'py', 'dx', 'dy', 'pu_nbhd', 'do_nbhd', 'duration', 'distance', 'fare', 'tip', 'passengers'];
export const exportSql = (where: string, limit: number): string =>
  `SELECT ${EXPORT_COLUMNS.map(c => (c.endsWith('_t') ? `strftime(${c}, '%Y-%m-%d %H:%M:%S') AS ${c}` : c)).join(', ')} FROM trips WHERE ${where} ORDER BY pickup_t LIMIT ${limit}`;

/**
 * A random sample of end points (x, y, and k = 0 pickup / 1 dropoff) of the trips matching a filter. Sampling must wrap the filter:
 * `... WHERE f USING SAMPLE n` samples first and filters after, returning about n x (fraction matching) rows.
 */
export function pointsSql(where: string, role: Role, n: number): string {
  // k: 0 for a pickup, 1 for a dropoff, so the map can color them differently
  const pick = (x: string, y: string, k: number, m: number) =>
    `SELECT * FROM (SELECT ${x} AS x, ${y} AS y, ${k} AS k FROM trips WHERE ${where}) USING SAMPLE ${m}`;
  if (role === 'pickup') return pick('px', 'py', 0, n);
  if (role === 'dropoff') return pick('dx', 'dy', 1, n);
  return `${pick('px', 'py', 0, Math.ceil(n / 2))} UNION ALL ${pick('dx', 'dy', 1, Math.floor(n / 2))}`;
}

// ---------- scatter plot ----------

type ScatterAxis = Pick<Attr, 'label' | 'expr' | 'max'>;
export const SCATTER_AXES: Record<string, ScatterAxis> = {
  hour: { label: 'Hour of day', expr: '("hour" + minute(pickup_t) / 60.0)', max: 24 },
  ...ATTRS,
};

/** A sample of trips with values on both plotted axes. Sampling wraps the filter, see `pointsSql`. */
export const scatterSql = (x: ScatterAxis, y: ScatterAxis, where: string, n: number): string =>
  `SELECT * FROM (SELECT ${x.expr} AS x, ${y.expr} AS y FROM trips WHERE ${where} AND ${x.expr} BETWEEN 0 AND ${x.max} AND ${y.expr} BETWEEN 0 AND ${y.max}) USING SAMPLE ${n}`;

/** Scatter rectangle in the selected axes' data units. */
export interface Brush { x0: number; x1: number; y0: number; y1: number }

export const brushSql = (x: ScatterAxis, y: ScatterAxis, b: Brush): string =>
  `(${inclusiveRange(x, b.x0, b.x1)} AND ${inclusiveRange(y, b.y0, b.y1)})`;

// ---------- heat map: a density grid in the map plane ----------

/** A square grid of `res` x `res` cells over a rectangle of the workspace plane. */
export interface Grid { crs?: string; x0: number; y0: number; cw: number; ch: number; res: number }

/**
 * Trips per grid cell. Cells are numbered `i` from the west and `j` from the south. With `byDay`, also per day (`d`, the
 * day's midnight in wall-clock seconds), for small multiples.
 */
export function heatSql(where: string, role: Role, g: Grid, byDay = false): string {
  const day = byDay ? `, ${DAY_OF} AS d` : '';
  const cells = (lon: string, lat: string) => {
    const [x, y] = projectedColumns(lon, lat, g.crs);
    return `SELECT CAST(floor((${x} - ${g.x0}) / ${g.cw}) AS INTEGER) AS i, CAST(floor((${y} - ${g.y0}) / ${g.ch}) AS INTEGER) AS j${day} FROM trips WHERE ${where}`;
  };
  const src = role === 'pickup' ? cells('px', 'py') : role === 'dropoff' ? cells('dx', 'dy') : `${cells('px', 'py')} UNION ALL ${cells('dx', 'dy')}`;
  const keys = byDay ? 'd, i, j' : 'i, j';
  return `SELECT ${keys}, count(*) AS n FROM (${src}) WHERE i >= 0 AND i < ${g.res} AND j >= 0 AND j < ${g.res} GROUP BY ${keys}`;
}
