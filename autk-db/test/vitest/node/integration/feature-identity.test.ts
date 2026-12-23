import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { FeatureCollection } from 'geojson';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadDb } from '../../../../src/duckdb-node';
import { GetLayerUseCase } from '../../../../src/use-cases/get-layer/use-case';
import { LoadGeojsonUseCase } from '../../../../src/use-cases/load-geojson/use-case';
import { SpatialJoinUseCase } from '../../../../src/use-cases/spatial-join/use-case';
import { UpdateTableUseCase } from '../../../../src/use-cases/update-table/use-case';
import { patchProperties } from '../../../../src/use-cases/patch-properties/use-case';
import { getFeatureIds, getFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { getColumnsFromDuckDbTableDescribe } from '../../../../src/utils';

let db: AsyncDuckDB;
let conn: AsyncDuckDBConnection;
let reader: GetLayerUseCase;

beforeAll(async () => {
  db = await loadDb();
  conn = await db.connect();
  await conn.query('INSTALL spatial; LOAD spatial; CREATE SCHEMA autk;');
  reader = new GetLayerUseCase(conn);
}, 120_000);
afterAll(async () => { await conn?.close(); await db?.terminate(); });

function identities(collection: FeatureCollection) {
  return Object.fromEntries(collection.features.map(feature => [feature.properties!.label, Reflect.get(feature, 'autkId')]));
}

async function legacyTable(name: string) {
  await conn.query(`CREATE TABLE autk.${name} AS
    SELECT 7 AS rowid, 'a' AS label, ST_Point(0, 0) AS geometry
    UNION ALL SELECT 7, 'b', ST_Point(1, 0)`);
  const columns = getColumnsFromDuckDbTableDescribe((await conn.query(`DESCRIBE autk.${name}`)).toArray());
  return { name, type: 'points' as const, source: 'json' as const, columns };
}

describe('session identity across DuckDB operations', () => {
  it('preserves source IDs through projection, clipping, joins and replacement', async () => {
    const input: FeatureCollection = { type: 'FeatureCollection', features: [2 ** 40 + 11, 99, 0].map((autkId, i) => ({
      type: 'Feature', autkId, id: String(i), properties: { label: String(i), autkId: 'user data' },
      geometry: { type: 'LineString', coordinates: [[-1, i], [1, i]] },
    })) };
    const table = await new LoadGeojsonUseCase(db, conn).exec({
      geojsonObject: input, outputTableName: 'roads', layerType: 'polylines',
      sourceCrs: 'EPSG:4326', workspaceCrs: 'EPSG:3857',
      boundingBox: { minLon: -500, minLat: -100, maxLon: 500, maxLat: 120000 },
    });
    const expected = { '0': 2 ** 40 + 11, '1': 99 };
    const clipped = await reader.exec(table);
    expect(identities(clipped)).toEqual(expected);
    const second = await reader.exec(table);
    second.features.reverse();
    expect(getFeatures(second, getFeatureIds(clipped)).map(f => f.id)).toEqual(clipped.features.map(f => f.id));
    expect(clipped.features.find(f => f.id === '0')?.geometry).toMatchObject({ coordinates: [[-500, 0], [500, 0]] });
    const matches = await legacyTable('matches');
    await reader.ensureTableIds(matches, 'autk');
    const joined = await new SpatialJoinUseCase(conn).exec({
      tableRootName: 'roads', tableJoinName: 'matches', groupBy: [{ column: '*', aggregateFn: 'collect' }],
    }, [table, matches], 'autk');
    const output = await reader.exec(joined);
    expect(identities(output)).toEqual(expected);
    expect(output.features.find(f => f.id === '0')?.properties?.sjoin.collect.matches).toHaveLength(2);
    expect(output.features.every(f => f.properties?.autkId === 'user data')).toBe(true);
    expect(JSON.stringify(output)).not.toContain('__autk_feature_id');
    output.features.reverse();
    const replaced = await new UpdateTableUseCase(db, conn).exec({
      tableName: 'roads', strategy: 'replace', data: output,
    }, joined);
    expect(identities(await reader.exec(replaced.table))).toEqual(expected);
  });

  it('initializes existing rows once even with concurrent reads and a duplicate user rowid', async () => {
    const table = await legacyTable('existing');
    await Promise.all([reader.ensureTableIds(table, 'autk'), reader.ensureTableIds(table, 'autk')]);
    const first = identities(await reader.exec(table));
    expect(first.a).toEqual(expect.any(Number));
    expect(first.b).toEqual(expect.any(Number));
    expect(first.a).not.toBe(first.b);
    expect(identities(await new GetLayerUseCase(conn).exec(table))).toEqual(first);
    expect(table.columns.filter(column => column.name === '__autk_feature_id')).toHaveLength(1);
  });

  it('rejects ambiguous patch targets and preserves large IDs and ID zero', async () => {
    await conn.query(`CREATE TABLE autk.patch_ids AS
      SELECT sid::BIGINT __autk_feature_id, ST_Point(0,0) geometry, '{"score":1}'::JSON properties
      FROM (VALUES (0), (0), (9007199254740991)) ids(sid)`);
    const columns = getColumnsFromDuckDbTableDescribe((await conn.query('DESCRIBE autk.patch_ids')).toArray());
    const table = { name: 'patch_ids', type: 'points' as const, source: 'user' as const, columns };
    const changes = [0, Number.MAX_SAFE_INTEGER].map(id => ({
      op: 'set' as const, id: id as AutkId, path: ['score'] as const, value: id ? 7 : 3,
    }));
    await expect(patchProperties(db, 'autk', table, changes)).rejects.toThrow(/duplicate/i);
    expect((await conn.query("SELECT * FROM autk.patch_ids WHERE (properties->>'score') = '1'")).numRows).toBe(3);
    await conn.query('DELETE FROM autk.patch_ids WHERE rowid = 0');
    expect(await patchProperties(db, 'autk', table, changes)).toEqual({ matched: 2, changed: 2 });
    const saved = (await conn.query("SELECT properties->>'score' AS score FROM autk.patch_ids ORDER BY __autk_feature_id")).toArray();
    expect(saved.map(row => row.score)).toEqual(['3', '7']);
  });

  it('shares the allocator across connections and preserves explicitly copied IDs', async () => {
    const other = await db.connect();
    try {
      const input: FeatureCollection = { type: 'FeatureCollection', features: [{
        type: 'Feature', properties: { label: 'a' }, geometry: { type: 'Point', coordinates: [1, 2] },
      }] };
      const fresh = structuredClone(input);
      async function load(connection: AsyncDuckDBConnection, name: string, data: FeatureCollection) {
        const table = await new LoadGeojsonUseCase(db, connection).exec({
          geojsonObject: data, outputTableName: name, layerType: 'points',
        });
        return identities(await new GetLayerUseCase(connection).exec(table)).a;
      }
      const first = await load(conn, 'original', input);
      expect(await load(other, 'independent', fresh)).not.toBe(first);
      expect(await load(other, 'copied', structuredClone(input))).toBe(first);
      for (const carry of [true, false]) {
        const name = carry ? 'carried' : 'regenerated';
        await conn.query(`CREATE TABLE autk.${name} AS SELECT properties, geometry${carry ? ', __autk_feature_id' : ''} FROM autk.original`);
        const columns = getColumnsFromDuckDbTableDescribe((await conn.query(`DESCRIBE autk.${name}`)).toArray());
        const table = { name, type: 'points' as const, source: 'json' as const, columns };
        await reader.ensureTableIds(table, 'autk');
        const id = identities(await reader.exec(table)).a;
        expect(typeof id).toBe('number');
        expect(id === first).toBe(carry);
      }
    } finally {
      await other.close();
    }
  });
});
