import { compareQueries } from './compare-queries';
import { readFileSync } from 'node:fs';
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { AutkDb } from '@urban-toolkit/autk-db';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { loadDb } from '../../autk-db/src/duckdb-node';
import { evaluateFilter } from '@urban-toolkit/autk-core';
import { emptyPlotFilters, plotFilterPredicate, type PlotFilters } from '../src/urban-chronicles/lot-filter-model';

vi.mock('../src/shared/duckdb', () => ({ initializeUseCaseDb: vi.fn() }));
let data: typeof import('../src/urban-chronicles/data');
let db: AsyncDuckDB;
let conn: AsyncDuckDBConnection;
const scope = { kind: 'neighborhood', region: 'BK09' } as const;
const signal = new AbortController().signal;
const filters: PlotFilters = {
  expression: 'F1 AND NOT F2',
  conditions: [
    { id: 'F1', attribute: 'lotarea', range: [2000, 5000] },
    { id: 'F2', attribute: 'landuse', range: ['09'] },
  ],
};

beforeAll(async () => {
  vi.stubGlobal('location', { href: 'https://example.test/' });
  data = await import('../src/urban-chronicles/data');
  db = await loadDb();
  conn = await db.connect();
  // Keep the production WHERE, projection, sampling and scope. Replace only the remote file.
  vi.spyOn(data.database, 'open').mockResolvedValue({
    rawQuery: async ({ query }: { query: string }) =>
      (await conn.query(query.replace(/read_parquet\([^)]*\)/, 'lots'))).toArray(),
  } as unknown as AutkDb);
}, 30_000);

afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await conn?.close();
  await db?.terminate();
});

async function ids(input: PlotFilters, level: 'lot' | 'block' = 'lot') {
  return (await data.queryMatchingLocations(scope, level, 2020, input, signal)).map(row => row.id).sort();
}

it('keeps matching children, full parent measures and geometry IDs in the requested year', async () => {
  await conn.query(`CREATE OR REPLACE TABLE lots AS
    SELECT *, '/BK09/lots.parquet' AS filename, 'shape-' || bbl AS geometry_id
    FROM (VALUES ('A',7,2500,'01',2020), ('B',7,8000,'01',2020), ('C',8,3000,NULL,2020),
      ('D',9,5000,'09',2020), ('E',9,NULL,'01',2020), ('F',10,2000,'02',2020),
      ('G',7,2500,'01',2019)) t(bbl,block,lotarea,landuse,year)`);
  const predicate = plotFilterPredicate(filters)!;
  const rows = (await conn.query('SELECT * FROM lots WHERE year = 2020')).toArray();
  const local = rows.filter(row => evaluateFilter(predicate, { read: field => row[field] })).map(row => row.bbl).sort();
  expect(local).toEqual(['A', 'C', 'F']);
  expect(await ids(filters)).toEqual(local);
  expect(await ids(filters, 'block')).toEqual(['10', '7', '8']);
  expect(await ids({ ...filters, expression: 'F1 AND NOT NOT F2' })).toEqual(['D']);
  expect(await ids(emptyPlotFilters)).toEqual(['A', 'B', 'C', 'D', 'E', 'F']);
  const shapes = await data.queryLotGeometryIds(['BK09'], 2020, filters, signal);
  expect(shapes.map(s => s.id).sort()).toEqual(['shape-A', 'shape-C', 'shape-F']);
  const [areas] = (await conn.query(`SELECT sum(lotarea)::INT AS total,
    sum(lotarea) FILTER (WHERE ${data.plotFilterSql(filters)})::INT AS matched
    FROM lots WHERE year = 2020 AND block = 7`)).toArray();
  expect([areas.total, areas.matched]).toEqual([10500, 2500]);
});

it('selects a parent even when the only matching building class is outside the scatter sample', async () => {
  await conn.query(`CREATE OR REPLACE TABLE lots AS
    SELECT bbl, 2020 AS year, 7 AS block, bbl AS lotarea, 1 AS assesstot,
      CASE WHEN row_number() OVER (ORDER BY hash(bbl), bbl) = 4001 THEN 'A''1' ELSE 'A1' END AS bldgclass
    FROM range(1, 4002) t(bbl)`);
  const input: PlotFilters = { expression: 'F1', conditions: [{ id: 'F1', attribute: 'bldgclass', range: ["A'1"] }] };
  const sample = await data.queryLotScatter(scope, 2020, 'lotarea', 'assesstot', signal);
  const matches = await ids(input);
  expect(matches).toHaveLength(1);
  expect(sample).toHaveLength(4000);
  expect(sample.some(row => String(row.x) === matches[0])).toBe(false);
  expect(await ids(input, 'block')).toEqual(['7']);
});

it('matches the previous SQL on the shipped BK09 Parquet partition', async () => {
  const bytes = readFileSync(new URL('../public/data/urban-chronicles/BK09/lots.parquet', import.meta.url));
  await conn.query('INSTALL parquet; LOAD parquet;');
  await db.registerFileBuffer('bk09.parquet', new Uint8Array(bytes));
  const comparisons: [PlotFilters, string][] = [
    [filters, "coalesce(lotarea BETWEEN 2000 AND 5000, false) AND NOT coalesce(landuse IN ('09'), false)"],
    [{
      expression: 'NOT F1 OR F2 AND F3',
      conditions: [
        { id: 'F1', kind: 'scatter', x: 'assessland', y: 'assesstot',
          range: { x: [100.25, 50000.75], y: [50000, 100000] } },
        { id: 'F2', attribute: 'bldgclass', range: ["A'1", 'B2'] },
        { id: 'F3', attribute: 'spdist1', range: ['MX'] },
      ],
    }, `NOT coalesce(assessland BETWEEN 100.25 AND 50000.75 AND assesstot BETWEEN 50000 AND 100000, false)
        OR coalesce(bldgclass IN ('A''1', 'B2'), false) AND coalesce(spdist1 IN ('MX'), false)`],
    [{
      expression: '',
      conditions: [
        { id: 'F1', attribute: 'officearea', range: [0, 0] },
        { id: 'F2', attribute: 'resarea', range: [100, 10000] },
        { id: 'F3', attribute: 'numbldgs', range: [1, 3] },
      ],
    }, `coalesce(officearea BETWEEN 0 AND 0, false) AND coalesce(resarea BETWEEN 100 AND 10000, false)
        AND coalesce(numbldgs BETWEEN 1 AND 3, false)`],
  ];
  for (const [input, baseline] of comparisons) {
    const compiled = data.plotFilterSql(input)!;
    const [result] = (await conn.query(`SELECT count(*) FILTER (WHERE ${baseline})::INT AS matches,
      count(*) FILTER (WHERE (${baseline}) IS DISTINCT FROM (${compiled}))::INT AS differences
      FROM read_parquet('bk09.parquet')`)).toArray();
    expect(result.matches).toBeGreaterThan(0);
    expect(result.differences).toBe(0);
    if (process.env.BENCH_CHRONICLES) {
      const sql = (predicate: string) => `SELECT DISTINCT block FROM read_parquet('bk09.parquet') WHERE ${predicate}`;
      await compareQueries(conn, 'BK09', sql(baseline), sql(compiled));
    }
  }
}, 30_000);
