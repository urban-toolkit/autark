import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const engines = vi.hoisted(() => [] as AsyncDuckDB[]);
vi.mock('../src/duckdb', () => ({ loadDb: async () => {
  const { loadDb } = await import('../src/duckdb-node');
  const engine = await loadDb(); engines.push(engine); return engine;
} }));
import { AutkDb } from '../src/db';

let db: AutkDb;
beforeAll(async () => { db = new AutkDb(); await db.init(); }, 120_000);
afterAll(async () => { await (db as any).conn?.close(); for (const engine of engines) await engine.terminate(); });

describe('raw query statement boundary', () => {
  it.each([
    "SELECT replace('delete', 'delete', 'ok') AS result",
    "SELECT 'drop; update' AS result; -- comment",
    'SELECT 1 AS "delete" /* nested /* comment ; */ ok */',
    'WITH t AS (SELECT 1 AS "update") SELECT * FROM t',
    'SELECT $$insert; delete$$ AS result',
  ])('accepts valid single SELECT: %s', async query => {
    expect(await db.rawQuery({ query, output: { type: 'RETURN_OBJECT' } })).toHaveLength(1);
  });

  it.each([
    'SELECT 1; CREATE TABLE injected_raw AS SELECT 1',
    'SELECT 1; COPY (SELECT 1) TO \'/tmp/autark-injected.csv\'',
    'SELECT 1; ATTACH \':memory:\' AS injected',
    'SELECT 1; PRAGMA enable_profiling',
    'SELECT 1; -- comment\nUSE main',
    'SELECT 1;;',
    'WITH x AS (DELETE FROM missing RETURNING *) SELECT * FROM x',
    'SELECT 1 /* unclosed',
    "SELECT 'unterminated",
  ])('rejects non-single-select SQL: %s', async query => {
    const conn = (db as any).conn;
    const before = (await conn.query('SELECT current_schema() AS name')).toArray()[0].name;
    await expect(db.rawQuery({ query, output: { type: 'RETURN_OBJECT' } })).rejects.toThrow(/SELECT queries/);
    expect((await conn.query('SELECT current_schema() AS name')).toArray()[0].name).toBe(before);
  });

  it('creates a result table from a SELECT with a trailing comment', async () => {
    const result = await db.rawQuery({ query: "SELECT replace('delete', 'delete', 'ok') AS value -- trailing comment", output: { type: 'CREATE_TABLE', tableName: 'safe_result' } });
    expect(result).toMatchObject({ name: 'safe_result' });
    const rows = await db.rawQuery({ query: 'SELECT value FROM safe_result', output: { type: 'RETURN_OBJECT' } });
    expect(rows).toEqual([{ value: 'ok' }]);
  });

  it('validates output table name before changing schema or executing SQL', async () => {
    const conn = (db as any).conn;
    const query = vi.spyOn(conn, 'query');
    try {
      await expect(db.rawQuery({ query: 'SELECT 1 n', output: { type: 'CREATE_TABLE', tableName: 'x; CREATE TABLE injected AS SELECT 1; --' } })).rejects.toThrow(/identifier/i);
      expect(query).not.toHaveBeenCalled();
    } finally { query.mockRestore(); }
  });
});
