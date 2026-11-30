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

describe('workspace SQL boundaries', () => {
  it.each(['analysis_2026', 'select'])('treats %s as one schema identifier', async name => {
    await db.setWorkspace(name);
    expect(db.getCurrentWorkspace()).toBe(name);
    const conn = (db as any).conn;
    const result = await conn.query('SELECT current_schema() AS name');
    expect(result.toArray()[0].name).toBe(name);
    const tables = await conn.query("SELECT count(*) AS n FROM information_schema.tables WHERE table_name = 'injected'");
    expect(Number(tables.toArray()[0].n)).toBe(0);
  });

  it.each(['', 'bad\0name', 'release-candidate', 'quoted"workspace', 'audit; CREATE TABLE injected AS SELECT 1; --'])('rejects invalid identifier %j without state changes', async name => {
    await db.setWorkspace('stable_workspace');
    const before = db.getWorkspaces();
    await expect(db.setWorkspace(name)).rejects.toThrow(/identifier/i);
    expect(db.getCurrentWorkspace()).toBe('stable_workspace');
    expect(db.getWorkspaces()).toEqual(before);
    const conn = (db as any).conn;
    expect((await conn.query('SELECT current_schema() AS name')).toArray()[0].name).toBe('stable_workspace');
    expect(Number((await conn.query("SELECT count(*) AS n FROM information_schema.tables WHERE table_name = 'injected'")).toArray()[0].n)).toBe(0);
  });

  it('does not register a workspace when switching schema fails', async () => {
    await db.setWorkspace('stable_workspace');
    const conn = (db as any).conn;
    const original = conn.query.bind(conn);
    const query = vi.spyOn(conn, 'query').mockImplementation((sql: string) => sql.startsWith('USE ') ? Promise.reject(new Error('use failed')) : original(sql));
    try {
      const before = db.getWorkspaces();
      await expect(db.setWorkspace('failed_workspace')).rejects.toThrow('use failed');
      expect(db.getWorkspaces()).toEqual(before);
      expect(db.getCurrentWorkspace()).toBe('stable_workspace');
    } finally { query.mockRestore(); }
  });
});
