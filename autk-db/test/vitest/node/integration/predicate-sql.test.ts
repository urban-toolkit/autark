import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { evaluateFilter, parseFilter, type AutkId, type ParsedFilter } from '@urban-toolkit/autk-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { filterSql } from '../../../../src/predicate-sql';
import { loadDb } from '../../../../src/duckdb-node';
import { layerFilterSql } from '../../../../src/use-cases/get-layer/filter';

const engines = vi.hoisted(() => [] as AsyncDuckDB[]);
vi.mock('../../../../src/duckdb', () => ({ loadDb: async () => {
  const { loadDb } = await import('../../../../src/duckdb-node');
  const engine = await loadDb();
  engines.push(engine);
  return engine;
} }));
import { AutkDb } from '../../../../src/db';

const fields = { area: 'number', use: 'string', active: 'boolean' } as const;
const columns = { area: 'lotarea', use: 'landuse', active: 'active' };
const sql = { nulls: 'sql' } as const;
const range = { op: 'range', field: 'area', min: 2000, max: 5000 };
const membership = { op: 'in', field: 'use', values: ['09'] };
const question = { op: 'and', terms: [range, { op: 'not', term: membership }] };
let engine: AsyncDuckDB;
let conn: AsyncDuckDBConnection;

beforeAll(async () => {
  engine = await loadDb();
  conn = await engine.connect();
  await conn.query(`CREATE TABLE lots AS SELECT * FROM (VALUES
    ('A', 7, 2500, '01', TRUE, 0), ('B', 7, 8000, '01', FALSE, 1),
    ('C', 8, 3000, NULL, TRUE, 2), ('D', 9, 5000, '09', NULL, 3),
    ('E', 9, NULL, '01', FALSE, 4), ('F', 10, 2000, '02', FALSE, 5)
  ) t(id, block, lotarea, landuse, active, sid)`);
}, 120_000);
afterAll(async () => {
  await conn?.close();
  await engine?.terminate();
  for (const db of engines) await db.terminate();
});

describe('filterSql', () => {
  it.each(['sql', 'false-at-leaf'] as const)('matches each Core truth value and aggregate under %s', async nulls => {
    const rows = (await conn.query('SELECT * FROM lots ORDER BY id')).toArray();
    const expressions = [
      question, membership, { ...membership, op: 'not-in' },
      { op: 'not', term: { op: 'not', term: membership } },
      { op: 'or', terms: [{ op: 'ids', values: [] }, range] },
      { op: 'and', terms: [{ op: 'ids', values: [0, 2, 2, 5] }, question] },
      { ...range, lower: 'open', upper: 'open' },
      { op: 'range', field: 'area', min: 2500 }, { op: 'range', field: 'area', max: 3000 },
      { op: 'is-null', field: 'area' }, { op: 'is-not-null', field: 'active' },
      { op: '==', field: 'active', value: false }, { op: '!=', field: 'use', value: '01' },
      ...['<', '<=', '>', '>=', '==', '!='].map(op => ({ op, field: 'area', value: 2500 })),
    ];
    for (const expression of expressions) {
      const filter = parseFilter(expression, fields, { nulls });
      const expected = rows.map(row => evaluateFilter(filter, {
        autkId: row.sid as AutkId, read: key => row[columns[key as keyof typeof columns]],
      }));
      const condition = filterSql(filter, columns, { idColumn: 'sid' });
      const results = (await conn.query(`SELECT ${condition} AS pass FROM lots ORDER BY id`)).toArray();
      expect(results.map(r => r.pass)).toEqual(expected);
    }
    const where = filterSql(parseFilter(question, fields, { nulls }), columns);
    const matches = (await conn.query(`SELECT id FROM lots WHERE ${where} ORDER BY id`)).toArray();
    expect(matches.map(row => row.id)).toEqual(nulls === 'sql' ? ['A', 'F'] : ['A', 'C', 'F']);
    const [totals] = (await conn.query(`SELECT sum(lotarea) AS total, sum(lotarea) FILTER (WHERE ${where}) AS matched
      FROM lots WHERE block = 7 AND block IN (SELECT block FROM lots WHERE ${where})`)).toArray();
    expect([Number(totals.total), Number(totals.matched)]).toEqual([10500, 2500]);
  });

  it('quotes identifiers, literal dots, apostrophes and negative decimals', async () => {
    const filter = parseFilter({ op: 'and', terms: [
      { op: 'in', field: 'use', values: ["A'1", "x') OR TRUE --"] },
      { op: '==', field: 'area', value: -0.125 },
    ] }, fields, sql);
    const where = filterSql(filter, { use: 'select".name', area: 'area' });
    const rows = await conn.query(`SELECT * FROM (VALUES ('A''1', -0.125), ('B', -0.125)) t("select"".name", area) WHERE ${where}`);
    expect(rows.numRows).toBe(1);
  });

  it('uses exact large identities, including in nested logic', async () => {
    const values = [...Array.from({ length: 4096 }, (_, i) => i * 2), Number.MAX_SAFE_INTEGER];
    const filter = parseFilter({ op: 'not', term: { op: 'ids', values } }, {}, sql);
    const condition = filterSql(filter, {}, { idColumn: 'sid' });
    const result = await conn.query(`SELECT * FROM (VALUES (0), (1), (8190), (9007199254740991)) t(sid) WHERE ${condition}`);
    expect(result.toArray().map(r => Number(r.sid))).toEqual([1]);
  });

  it('rejects unbound fields, unchecked expressions and missing ID bindings', () => {
    const filter = parseFilter(range, fields, sql);
    expect(() => filterSql(filter, Object.create(columns))).toThrow(/Missing/);
    expect(() => filterSql(filter, { area: 'x\0y' })).toThrow(/identifier/);
    expect(() => filterSql(parseFilter({ op: 'ids', values: [] }, {}, sql), {})).toThrow(/session ID/);
    expect(() => filterSql({ ...filter, expression: { ...range, min: '0 OR TRUE' } } as unknown as ParsedFilter, columns)).toThrow(/min/);
  });

  it('does not let SQL coerce category text to numbers', async () => {
    const ids = filterSql(parseFilter({ op: 'ids', values: [1] }, {}, sql), {}, { idColumn: 'landuse' });
    await expect(conn.query(`SELECT * FROM lots WHERE ${ids}`)).rejects.toThrow();
    const where = filterSql(parseFilter(range, fields, sql), { area: 'landuse' });
    await expect(conn.query(`SELECT * FROM lots WHERE ${where}`)).rejects.toThrow();
  });
});

describe('stored layer filtering', () => {
  it('binds only exported columns for flat tables', async () => {
    const table = { name: 'lots', type: 'points' as const, source: 'json' as const,
      columns: [{ name: 'lotarea', type: 'INTEGER' }, { name: 'geometry', type: 'GEOMETRY' }] };
    const filter = parseFilter({ ...range, field: 'lotarea' }, { lotarea: 'number' }, sql);
    const where = layerFilterSql(table, filter);
    expect((await conn.query(`SELECT * FROM lots WHERE ${where}`)).numRows).toBe(4);
    expect(() => layerFilterSql(table, parseFilter(range, fields, sql))).toThrow(/Unknown layer field/);
    expect(() => layerFilterSql({ ...table, type: 'raster', source: 'user' }, filter)).toThrow(/vector/);
  });

  it('filters stored GeoJSON properties and keeps original order, bounds and session IDs', async () => {
    const db = new AutkDb();
    await db.init();
    const props = [
      { area: 2500, use: '01', compute: { score: 0.25 }, 'compute.score': 1, active: true },
      { area: 3000, use: null, 'compute.score': 0.8, active: false },
      { area: 4000, use: '09', compute: { score: null }, 'compute.score': 1 },
    ];
    await db.loadGeojson({ outputTableName: 'records', sourceCrs: 'EPSG:3395', geojsonObject: {
      type: 'FeatureCollection', features: props.map((properties, i) => ({
        type: 'Feature', id: String(i), geometry: { type: 'Point', coordinates: [i, i] }, properties,
      })),
    } });
    const all = await db.getLayer('records');
    const read = (filter: ParsedFilter) => db.getLayer('records', { filter });
    const selected = await read(parseFilter(question, fields, { nulls: 'false-at-leaf' }));
    expect(selected).toEqual({ ...all, features: all.features.slice(0, 2) });
    const score = parseFilter({ op: '>', field: 'compute.score', value: 0.5 }, { 'compute.score': 'number' }, sql);
    expect((await read(score)).features).toEqual([all.features[1]]);
    const id = Reflect.get(all.features[2], 'autkId');
    const mixed = parseFilter({ op: 'or', terms: [
      { op: 'ids', values: [id] }, { op: '==', field: 'active', value: true },
    ] }, fields, sql);
    expect((await read(mixed)).features).toEqual([all.features[0], all.features[2]]);
    expect((await read(parseFilter({ op: 'ids', values: [] }, {}, sql))).features).toEqual([]);
    const connection = Reflect.get(db, 'conn') as AsyncDuckDBConnection;
    const exec = vi.spyOn(connection, 'query');
    try {
      await expect(read({ ...score, expression: { op: 'ids', values: [-1] } } as unknown as ParsedFilter)).rejects.toThrow(/autkId/);
      expect(exec).not.toHaveBeenCalled();
    } finally {
      exec.mockRestore();
    }
  }, 120_000);
});
