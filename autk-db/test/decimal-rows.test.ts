import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const engines = vi.hoisted(() => [] as AsyncDuckDB[]);
vi.mock('../src/duckdb', () => ({ loadDb: async () => {
  const { loadDb } = await import('../src/duckdb-node');
  const engine = await loadDb(); engines.push(engine); return engine;
} }));
import { AutkDb } from '../src/db';

let db: AutkDb;
beforeAll(async () => {
  vi.stubGlobal('self', globalThis);
  db = new AutkDb(); await db.init();
}, 120_000);
afterAll(async () => { await (db as any).conn?.close(); for (const engine of engines) await engine.terminate(); vi.unstubAllGlobals(); });

describe('DECIMAL columns in plain rows', () => {
  it('rawQuery returns DECIMAL values as numbers, with the decimal point in place', async () => {
    const rows = await db.rawQuery({
      query: `SELECT 2.5 AS x, -12.345 AS negative, 0.05 AS small, -0.5 AS small_negative, 7.00 AS whole,
                     CAST(NULL AS DECIMAL(9, 2)) AS missing, 1234567890123.25 AS wide,
                     2.5::DOUBLE AS double_value, 7 AS integer_value, 'text' AS text_value`,
      output: { type: 'RETURN_OBJECT' },
    });
    expect(rows).toEqual([{
      x: 2.5, negative: -12.345, small: 0.05, small_negative: -0.5, whole: 7, missing: null, wide: 1234567890123.25,
      double_value: 2.5, integer_value: 7, text_value: 'text',
    }]);
  });

  it('getTable returns DECIMAL columns of a VALUES table as numbers', async () => {
    await db.rawQuery({
      query: `SELECT * FROM (VALUES (1, -73.99, 40.75), (2, -74.01, 40.71)) AS t(id, lon, lat)`,
      output: { type: 'CREATE_TABLE', tableName: 'decimal_points' },
    });
    expect(await db.getTable('decimal_points')).toEqual([
      { id: 1, lon: -73.99, lat: 40.75 },
      { id: 2, lon: -74.01, lat: 40.71 },
    ]);
  });
});
