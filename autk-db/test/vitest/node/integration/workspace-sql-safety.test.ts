import { describe, expect, it, vi } from 'vitest';
import { useDatabase } from '../../../fixtures/database';

const db = useDatabase();

describe('workspace SQL boundaries', () => {
  it.each(['analysis_2026', 'select', 'release-candidate', 'quoted"workspace', 'audit; CREATE TABLE injected AS SELECT 1; --'])('treats %s as one schema identifier', async name => {
    await db.setWorkspace(name);
    expect(db.getCurrentWorkspace()).toBe(name);
    const conn = (db as any).conn;
    const result = await conn.query('SELECT current_schema() AS name');
    expect(result.toArray()[0].name).toBe(name);
    const tables = await conn.query("SELECT count(*) AS n FROM information_schema.tables WHERE table_name = 'injected'");
    expect(Number(tables.toArray()[0].n)).toBe(0);
  });

  it.each(['', 'bad\0name'])('rejects invalid identifier %j without state changes', async name => {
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
