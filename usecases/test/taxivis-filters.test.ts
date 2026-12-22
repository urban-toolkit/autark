import { compareQueries } from './compare-queries';
import { readFileSync } from 'node:fs';
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { NamedSelection, lonLatToCrs, registerCrs } from '@urban-toolkit/autk-core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { loadDb } from '../../autk-db/src/duckdb-node';
import { createEngine } from '../src/taxivis/engine';
import { createWorkspaceState } from '../src/taxivis/state';
import * as sql from '../src/taxivis/sql';

let db: AsyncDuckDB;
let conn: AsyncDuckDBConnection;

beforeAll(async () => {
  db = await loadDb();
  conn = await db.connect();
  await conn.query('INSTALL spatial; LOAD spatial;');
  await conn.query(`CREATE TABLE trips AS
    SELECT *, pickup_t + INTERVAL 5 MINUTE AS dropoff_t, 300 AS duration, 1 AS passengers,
      1 AS px, 2 AS py, 3 AS dx, 4 AS dy, 1 AS pu_nbhd, 2 AS do_nbhd,
      hour(pickup_t) AS "hour", dayofweek(pickup_t) AS dow
    FROM (VALUES ('A', TIMESTAMP '2013-01-01 09:00:00', 78, 1, 1),
                 ('B', TIMESTAMP '2013-01-01 10:00:00', 82, 2, 2),
                 ('C', TIMESTAMP '2013-01-01 09:15:00', 20, 2, 2),
                 ('D', TIMESTAMP '2013-01-01 09:30:00', 94, 5, 2),
                 ('E', TIMESTAMP '2013-01-01 09:45:00', 99, 3, 4))
    AS t(id, pickup_t, fare, distance, tip)`);
}, 30_000);

afterAll(async () => {
  await conn?.close();
  await db?.terminate();
});

async function keys(where: string) {
  const rows = await conn.query(`SELECT id FROM trips WHERE ${where} ORDER BY id`);
  return rows.toArray().map(row => row.id);
}

function workspace() {
  const state = createWorkspaceState({ querySelector: () => null } as unknown as HTMLElement);
  const start = Date.UTC(2013, 0, 1, 9) / 1000;
  Object.assign(state.S, {
    db: { rawQuery: async ({ query }: { query: string }) => (await conn.query(query)).toArray() },
    time: { win: { start, end: start + 3600 }, rec: { days: Array(7).fill(true), hours: Array(24).fill(true) } },
    histogramAttr: 'fare', histogramBrush: [39, 39], measure: 'count',
    scatterX: 'distance', scatterY: 'tip', brush: { x0: 1, x1: 3, y0: 1, y1: 4 },
    showMode: 'hoods', mapEndpoints: 'both',
  });
  const sel = new NamedSelection('Test', '#336699');
  sel.addPlace({ kind: 'feature', layer: sql.NEIGHBORHOODS, id: 1 });
  state.queries.push({ id: 1, sel, role: 'pickup', ranges: { fare: [20, 99], passengers: [1, 1] } });
  return state;
}

it('keeps each chart context, focused endpoints and exported trip IDs consistent', async () => {
  const state = workspace();
  const engine = createEngine(state);
  // Observe the production clauses before aggregation and random sampling.
  const series = vi.spyOn(sql, 'seriesSql');
  const histogram = vi.spyOn(sql, 'histogramSql');
  const scatter = vi.spyOn(sql, 'scatterSql');
  try {
    const [result] = (await engine.runQueries(() => false))!;
    expect(await keys(series.mock.calls[0][0])).toEqual(['A', 'B', 'E']);
    expect(await keys(histogram.mock.calls[0][1])).toEqual(['A', 'C', 'E']);
    expect(await keys(scatter.mock.calls[0][2])).toEqual(['A', 'D', 'E']);
    expect(await keys(result.mapWhere)).toEqual(['A', 'E']);
    const start = state.S.time.win.start;
    expect(result.series).toEqual([[start, 2], [start + 3600, 1]]);
    expect(result.hist).toEqual([[10, 1], [39, 2]]);
    expect(result.scatter.sort()).toEqual([[1, 1], [3, 4], [5, 2]]);
    expect(result.count).toBe(2);
    expect(result.hoods?.sort()).toEqual([[1, 2], [2, 2]]);
    const csv = await engine.exportCsv(String);
    expect(csv.text.trim().split('\n').slice(1).map(row => row.split(',')[1])).toEqual(['A', 'E']);

    state.S.brush = null;
    state.S.histogramBrush = null;
    state.S.mapEndpoints = 'dropoff';
    const [cleared] = (await engine.runQueries(() => false))!;
    expect(await keys(cleared.mapWhere)).toEqual(['A', 'C', 'D', 'E']);
    expect(cleared.hoods).toEqual([[2, 4]]);
  } finally {
    vi.restoreAllMocks();
  }
});

it('keeps derived axes in display units and preserves SQL nulls', async () => {
  const where = sql.rangeSql({ distance: [1, 3], duration: [5, 5], fare_per_mile: [30, 78] });
  expect(await keys(where)).toEqual(['A', 'B', 'E']);
  const brush = sql.brushSql(sql.SCATTER_AXES.hour, sql.SCATTER_AXES.tip, { x0: 9.25, x1: 9.75, y0: 2, y1: 4 });
  expect(await keys(brush)).toEqual(['C', 'D', 'E']);
  const distance = sql.rangeSql({ distance: [1, 3] });
  const [row] = (await conn.query(`SELECT (${distance}) AS matched, NOT (${distance}) AS negated
    FROM (SELECT NULL::DOUBLE AS distance)`)).toArray();
  expect(row.matched).toBeNull();
  expect(row.negated).toBeNull();
});

it('rejects invalid numeric bounds before reading trips and recovers on a valid request', async () => {
  const state = workspace();
  const engine = createEngine(state);
  const read = vi.spyOn(state.S.db, 'rawQuery');
  try {
    state.queries[0].ranges = { fare: [NaN, 10] };
    await expect(engine.runQueries(() => false)).rejects.toThrow(/finite number/);
    state.queries[0].ranges = { duration: [6, 5] };
    await expect(engine.runQueries(() => false)).rejects.toThrow(/Invalid axis range/);
    state.queries[0].ranges = { fare: [20, 99] };
    state.S.brush = { x0: 1, x1: 3, y0: 4, y1: 1 };
    await expect(engine.runQueries(() => false)).rejects.toThrow(/reversed bounds/);
    expect(read).not.toHaveBeenCalled();
    state.S.brush = null;
    state.queries[0].ranges = { fare: [78, 78] };
    const [recovered] = (await engine.runQueries(() => false))!;
    expect(await keys(recovered.mapWhere)).toEqual(['A']);
  } finally {
    read.mockRestore();
  }
});

it('matches previous range and brush SQL on the January CSV sample', async () => {
  const bytes = readFileSync(new URL('../public/data/taxivis/trips-2013-01-1pct.csv', import.meta.url));
  await db.registerFileBuffer('january.csv', new Uint8Array(bytes));
  await conn.query("CREATE TABLE january AS SELECT * FROM read_csv_auto('january.csv')");
  const cases = [
    ['fare >= 10 AND fare <= 50 AND passengers >= 1 AND passengers <= 3',
      sql.rangeSql({ fare: [10, 50], passengers: [1, 3] })],
    ['distance BETWEEN 1.25 AND 3.75 AND tip BETWEEN 1 AND 4',
      sql.brushSql(sql.SCATTER_AXES.distance, sql.SCATTER_AXES.tip, { x0: 1.25, x1: 3.75, y0: 1, y1: 4 })],
    ['duration / 60.0 BETWEEN 5 AND 30 AND fare BETWEEN 7.5 AND 15',
      sql.brushSql(sql.SCATTER_AXES.duration, sql.SCATTER_AXES.fare, { x0: 5, x1: 30, y0: 7.5, y1: 15 })],
  ];
  for (const [previous, candidate] of cases) {
    const [result] = (await conn.query(`SELECT count(*) FILTER (WHERE ${previous})::INT AS matches,
      count(*) FILTER (WHERE (${previous}) IS DISTINCT FROM (${candidate}))::INT AS differences FROM january`)).toArray();
    expect(result.matches).toBeGreaterThan(0);
    expect(result.differences).toBe(0);
    if (process.env.BENCH_TAXIVIS) {
      const count = (where: string) => `SELECT count(*) FROM january WHERE ${where}`;
      await compareQueries(conn, `January (${result.matches} matches)`, count(previous), count(candidate));
    }
  }
}, 30_000);

it('bins trip endpoints in the same registered projection as the map', async () => {
  const crs = 'AUTK:TAXI_31N';
  registerCrs(crs, '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs');
  const [x, y] = lonLatToCrs(crs, 1, 2);
  const query = sql.heatSql('true', 'pickup', { crs, x0: x - 15, y0: y - 25, cw: 10, ch: 10, res: 4 });
  const cells = (await conn.query(query)).toArray();
  expect(cells).toHaveLength(1);
  expect([cells[0].i, cells[0].j, Number(cells[0].n)]).toEqual([1, 2, 5]);
});
