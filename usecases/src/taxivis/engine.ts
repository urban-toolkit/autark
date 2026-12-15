// Asks the database the questions behind every view: for each query, its hourly series, histogram, scatter
// sample, and its trips as dots or as a heat grid. Returns the answers; drawing them is mapview.ts and panels.ts.
import { ALL_COLOR, POINT_LIMIT, SCATTER_N } from './config';
import type { Result, TimeSel, WorkspaceState } from './state';
import { ATTRS, EXPORT_COLUMNS, SCATTER_AXES, Grid, Query, brushSql, cloneRec, countSql, dayProfileSql, exportSql, heatSql, histogramBrushSql, histogramSql, hoodCountSql, hourProfileSql, isEmpty, neededTables, pointsSql, querySql, scatterSql, seriesSql, timeSql } from './sql';

type PairCache = Map<string, [number, number][]>;
interface DatabaseCache {
  tables: Map<string, Promise<unknown>>;
  series: PairCache;
  scatter: PairCache;
}

const databaseCaches = new WeakMap<WorkspaceState['S']['db'], DatabaseCache>();
function cacheFor(db: WorkspaceState['S']['db']) {
  let cache = databaseCaches.get(db);
  if (!cache) {
    cache = { tables: new Map(), series: new Map(), scatter: new Map() };
    databaseCaches.set(db, cache);
  }
  return cache;
}

const pairs = <T extends object>(rows: T[], a: keyof T, b: keyof T) => rows.map(r => [Number(r[a]), Number(r[b])] as [number, number]);

export interface Slice { label: string; color: string; count: number; cells: [number, number, number][]; profile: number[] }
export const MAX_SLICES = 14;
export const EXPORT_LIMIT = 250000;

interface Job { q: Query | null; where: string; label: string; color: string }

const dayLabel = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const timeLabel = (t: TimeSel) => {
  const a = dayLabel(t.win.start), b = dayLabel(t.win.end - 1);
  return a === b ? a : `${a} to ${b}`;
};

export function createEngine(state: WorkspaceState) {
  const { S, queries } = state;
  const sql = async <T>(text: string) => await S.db.rawQuery<T[]>({ query: text, output: { type: 'RETURN_OBJECT' } }) as T[];

  async function cachedPairs(cache: PairCache, query: string, x: string, y: string) {
    const cached = cache.get(query);
    if (cached) return cached;
    const result = pairs(await sql<Record<string, number>>(query), x, y);
    if (cache.size >= 64) cache.delete(cache.keys().next().value!);
    cache.set(query, result);
    return result;
  }


  /** Drawn polygons are tested against the trips once, into a table of ids that every view then joins on. */
  async function ensureTables(tables: ReadonlyMap<string, string>, isStale: () => boolean = () => false) {
    const madeTables = cacheFor(S.db).tables;
    for (const [name, select] of tables) {
      if (isStale()) return;
      let pending = madeTables.get(name);
      if (!pending) {
        pending = S.db.rawQuery({ query: select, output: { type: 'CREATE_TABLE', tableName: name } })
          .catch(error => { madeTables.delete(name); throw error; });
        madeTables.set(name, pending);
      }
      await pending;
    }
  }

  /** One thing to answer: a query, or "all trips" when there is none. `where` is everything but time. */

  function jobs(): Job[] {
    const picked = queries.filter(q => !isEmpty(q));
    if (!picked.length) return [{ q: null, where: 'true', label: 'All trips', color: ALL_COLOR }];
    return picked.map(q => ({ q, where: querySql(q), label: `Query ${queries.indexOf(q) + 1}`, color: q.sel.color }));
  }

  /** Each plot sees the other plots' filters and keeps the context used to edit its own selection. */
  function requestSnapshot() {
    const { brush, histogramBrush, histogramAttr, measure, showMode, mapEndpoints, grid, activeId } = S;
    const histogram = ATTRS[histogramAttr], x = SCATTER_AXES[S.scatterX], y = SCATTER_AXES[S.scatterY];
    const histogramFilter = histogramBrush ? ` AND ${histogramBrushSql(histogram, histogramBrush)}` : '';
    const scatterFilter = brush ? ` AND ${brushSql(x, y, brush)}` : '';
    const time = { win: { ...S.time.win }, rec: cloneRec(S.time.rec) };
    const temporalFilter = timeSql(time.win, time.rec);
    const tables = new Map(queries.filter(q => !isEmpty(q)).flatMap(neededTables));
    const requests = jobs().map(job => {
      const where = `${job.where} AND ${temporalFilter}`;
      return { ...job, filters: {
        series: job.where + histogramFilter + scatterFilter,
        histogram: where + scatterFilter,
        scatter: where + histogramFilter,
        focused: where + histogramFilter + scatterFilter,
      } };
    });
    return { requests, tables, time, histogram, x, y, measure, showMode, mapEndpoints, grid, activeId };
  }

  /** The answers for every query, or null if `isStale()` says a newer request has replaced this one. */
  async function runQueries(isStale: () => boolean): Promise<Result[] | null> {
    const request = requestSnapshot();
    await ensureTables(request.tables, isStale);
    if (isStale()) return null;
    const results: Result[] = [];
    for (const j of request.requests) {
      const series = await cachedPairs(cacheFor(S.db).series, seriesSql(j.filters.series, request.measure), 't', 'n');
      if (isStale()) return null;
      const { focused } = j.filters;
      const hist = pairs(await sql<{ bin: number; n: number }>(histogramSql(request.histogram, j.filters.histogram)), 'bin', 'n');
      const scatter = await cachedPairs(cacheFor(S.db).scatter, scatterSql(request.x, request.y, j.filters.scatter, SCATTER_N), 'x', 'y');
      if (isStale()) return null;
      const count = Number((await sql<{ n: number }>(countSql(focused)))[0].n);
      if (isStale()) return null;
      const map = await queryMap(focused, count, request);
      if (isStale()) return null;
      results.push({ q: j.q, label: j.label, color: j.color, count, series, hist, scatter, mapWhere: focused, ...map });
    }
    return results;
  }

  async function queryMap(focused: string, count: number, { showMode, mapEndpoints, grid }: Pick<typeof S, 'showMode' | 'mapEndpoints' | 'grid'>) {
    const asHoods = showMode === 'hoods';
    const hoods = asHoods ? pairs(await sql<{ h: number; n: number }>(hoodCountSql(focused, mapEndpoints)), 'h', 'n') : null;
    const asHeat = !asHoods && count > 0 && (showMode === 'heat' || (showMode === 'auto' && count > POINT_LIMIT));
    const heat = asHeat
      ? (await sql<{ i: number; j: number; n: number }>(heatSql(focused, mapEndpoints, grid))).map(r => [Number(r.i), Number(r.j), Number(r.n)] as [number, number, number])
      : null;
    const points = count > 0 && !asHeat && !asHoods
      ? (await sql<{ x: number; y: number; k: number }>(pointsSql(focused, mapEndpoints, POINT_LIMIT))).map(r => [Number(r.x), Number(r.y), Number(r.k)] as [number, number, number])
      : [];
    return { hoods, heat, points };
  }

  /** Reproject the matching trips without rerunning the plot and count queries. */
  async function runMapQueries(previous: readonly Result[], isStale: () => boolean): Promise<Result[] | null> {
    const { showMode, mapEndpoints, grid } = S;
    const results: Result[] = [];
    for (const result of previous) {
      const map = await queryMap(result.mapWhere, result.count, { showMode, mapEndpoints, grid });
      if (isStale()) return null;
      results.push({ ...result, ...map });
    }
    return results;
  }

  // ---------- small multiples ----------

  /**
   * The small multiples: one per day retained by the shared time filter for the active query,
   * or one per query. Each is a density grid over `grid` and a profile by hour of the day. Null if a newer request replaced this.
   */
  async function runMultiples(split: 'day' | 'query', grid: Grid, colors: readonly string[], isStale: () => boolean): Promise<{ slices: Slice[]; more: number } | null> {
    const request = requestSnapshot();
    await ensureTables(request.tables, isStale);
    if (isStale()) return null;
    const all = request.requests;
    const slices: Slice[] = [];
    if (split === 'query') {
      for (const [k, j] of all.entries()) {
        if (k >= MAX_SLICES) break;
        const { focused } = j.filters;
        const cells = (await sql<{ i: number; j: number; n: number }>(heatSql(focused, request.mapEndpoints, grid))).map(r => [Number(r.i), Number(r.j), Number(r.n)] as [number, number, number]);
        const profile = Array<number>(24).fill(0);
        for (const r of await sql<{ h: number; n: number }>(hourProfileSql(focused))) profile[Number(r.h)] = Number(r.n);
        if (isStale()) return null;
        slices.push({ label: `${j.label} · ${timeLabel(request.time)}`, color: j.color, count: profile.reduce((a, b) => a + b, 0), cells, profile });
      }
      return { slices, more: Math.max(0, all.length - MAX_SLICES) };
    }
    const active = all.find(j => j.q && j.q.id === request.activeId) ?? all[0];
    const { focused } = active.filters;
    const days = new Map<number, Slice>();
    const dayOf = (d: number) => {
      let s = days.get(d);
      if (!s) { s = { label: dayLabel(d), color: '', count: 0, cells: [], profile: Array<number>(24).fill(0) }; days.set(d, s); }
      return s;
    };
    for (const r of await sql<{ d: number; h: number; n: number }>(dayProfileSql(focused))) {
      const s = dayOf(Number(r.d));
      s.profile[Number(r.h)] = Number(r.n);
      s.count += Number(r.n);
    }
    const keep = [...days.keys()].sort((a, b) => a - b).slice(0, MAX_SLICES);
    const kept = new Set(keep);
    for (const r of await sql<{ d: number; i: number; j: number; n: number }>(heatSql(focused, request.mapEndpoints, grid, true))) {
      if (kept.has(Number(r.d))) days.get(Number(r.d))!.cells.push([Number(r.i), Number(r.j), Number(r.n)]);
    }
    if (isStale()) return null;
    keep.forEach((d, i) => { const s = days.get(d)!; s.color = colors[i % colors.length]; slices.push(s); });
    return { slices, more: Math.max(0, days.size - MAX_SLICES) };
  }

  /**
   * The trips of every query (with the shared time filter, attribute ranges and scatter plot brush), as CSV text with a `query`
   * column and the neighborhood names. At most EXPORT_LIMIT trips in all; `truncated` says whether some were left out.
   */
  async function exportCsv(hoodName: (id: number) => string): Promise<{ text: string; rows: number; truncated: boolean }> {
    const request = requestSnapshot();
    await ensureTables(request.tables);
    const header = ['query', ...EXPORT_COLUMNS, 'pu_name', 'do_name'];
    const lines = [header.join(',')];
    let left = EXPORT_LIMIT, truncated = false;
    const cell = (v: unknown) => { const t = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    for (const j of request.requests) {
      if (left <= 0) { truncated = true; break; }
      const { focused } = j.filters;
      const rows = await sql<Record<string, unknown>>(exportSql(focused, left + 1));
      if (rows.length > left) { truncated = true; rows.length = left; }
      for (const r of rows) {
        lines.push([j.label, ...EXPORT_COLUMNS.map(c => r[c]), hoodName(Number(r.pu_nbhd)), hoodName(Number(r.do_nbhd))].map(cell).join(','));
      }
      left -= rows.length;
    }
    return { text: lines.join('\n') + '\n', rows: lines.length - 1, truncated };
  }

  return { runQueries, runMapQueries, runMultiples, exportCsv };
}
