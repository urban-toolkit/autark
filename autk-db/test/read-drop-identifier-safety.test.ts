import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const engines = vi.hoisted(() => [] as AsyncDuckDB[]);
vi.mock('../src/duckdb', () => ({ loadDb: async () => {
  const { loadDb } = await import('../src/duckdb-node');
  const engine = await loadDb(); engines.push(engine); return engine;
} }));
import { AutkDb } from '../src/db';
import { GetTableUseCase } from '../src/use-cases/get-table/use-case';
import { GetLayerUseCase } from '../src/use-cases/get-layer/use-case';
import { GetLayerBboxUseCase } from '../src/use-cases/get-layer-bbox/use-case';
import { DropTableUseCase } from '../src/use-cases/drop-table/use-case';
import { quoteSqlIdentifier } from '../src/utils';

let db: AutkDb;
let conn: any;
const schema = 'read-"schema';
const table = 'select-"layer';
const metadata = { source: 'geojson' as const, type: 'points' as const, name: table, columns: [
  { name: 'geometry', type: 'GEOMETRY' }, { name: "quoted'\"column", type: 'VARCHAR' },
] };
beforeAll(async () => {
  db = new AutkDb(); await db.init(); conn = (db as any).conn;
  await conn.query(`CREATE SCHEMA ${quoteSqlIdentifier(schema)}`);
  await conn.query(`CREATE TABLE ${quoteSqlIdentifier(schema)}.${quoteSqlIdentifier(table)} (geometry GEOMETRY, ${quoteSqlIdentifier("quoted'\"column")} VARCHAR)`);
  await conn.query(`INSERT INTO ${quoteSqlIdentifier(schema)}.${quoteSqlIdentifier(table)} VALUES (ST_Point(1, 2), 'safe')`);
}, 120_000);
afterAll(async () => { await conn?.close(); for (const engine of engines) await engine.terminate(); });

describe('read and drop identifier boundaries', () => {
  it('reads and exports a quoted schema, table, and property column', async () => {
    expect(await new GetTableUseCase(conn).exec(table, schema)).toHaveLength(1);
    expect(await new GetLayerBboxUseCase(conn).exec({ layerTableName: table, workspace: schema }))
      .toEqual({ minLon: 1, minLat: 2, maxLon: 1, maxLat: 2 });
    const features = (await new GetLayerUseCase(conn).exec(metadata, schema)).features;
    expect(features[0].properties).toEqual({ "quoted'\"column": 'safe' });
  });

  it('does not execute statements embedded in read, bbox, export, or drop identifiers', async () => {
    const injected = `${table}; CREATE TABLE autk.injected_read AS SELECT 1; --`;
    await expect(new GetTableUseCase(conn).exec(injected, schema)).rejects.toThrow();
    await expect(new GetLayerBboxUseCase(conn).exec({ layerTableName: injected, workspace: schema })).rejects.toThrow();
    await expect(new GetLayerUseCase(conn).exec({ ...metadata, name: injected }, schema)).rejects.toThrow();
    const result = await new DropTableUseCase(conn).exec({ tableName: injected, workspace: schema });
    expect(result.success).toBe(true); // DROP IF EXISTS targets a nonexistent, safely quoted name.
    expect(Number((await conn.query("SELECT count(*) n FROM information_schema.tables WHERE table_name = 'injected_read'")).toArray()[0].n)).toBe(0);
    expect(await new GetTableUseCase(conn).exec(table, schema)).toHaveLength(1);
  });

  it('treats an injected workspace as one identifier rather than executing it', async () => {
    const workspace = `${schema}; CREATE TABLE autk.injected_schema AS SELECT 1; --`;
    await expect(new GetTableUseCase(conn).exec(table, workspace)).rejects.toThrow();
    const result = await new DropTableUseCase(conn).exec({ tableName: table, workspace });
    expect(result.success).toBe(true); // DuckDB treats a missing schema as a no-op for DROP IF EXISTS.
    expect(Number((await conn.query("SELECT count(*) n FROM information_schema.tables WHERE table_name = 'injected_schema'")).toArray()[0].n)).toBe(0);
    expect(await new GetTableUseCase(conn).exec(table, schema)).toHaveLength(1);
  });

  it('drops exactly the requested quoted table', async () => {
    expect((await new DropTableUseCase(conn).exec({ tableName: table, workspace: schema })).success).toBe(true);
    await expect(new GetTableUseCase(conn).exec(table, schema)).rejects.toThrow();
  });
});
