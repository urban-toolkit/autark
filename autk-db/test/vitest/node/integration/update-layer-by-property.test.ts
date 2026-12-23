import type { AutkId } from '@urban-toolkit/autk-core';
import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Feature, Point } from 'geojson';
import { loadDb } from '../../../../src/duckdb-node';

const native = vi.hoisted(() => ({ db: undefined as AsyncDuckDB | undefined }));
vi.mock('../../../../src/duckdb', () => ({ loadDb: async () => native.db }));
import { AutkDb } from '../../../../src/db';

let db: AutkDb;
beforeAll(async () => {
  native.db = await loadDb(); vi.stubGlobal('self', globalThis);
  db = new AutkDb(); await db.init();
}, 120_000);
afterAll(async () => { await (db as any)?.conn?.close(); await native.db?.terminate(); vi.unstubAllGlobals(); });

/** A point with no GeoJSON id, whose properties carry its id under *key* (`id` by default) and a `value`. */
const zone = (id: number, value: number, coordinates: [number, number], key = 'id'): Feature => ({
  type: 'Feature', geometry: { type: 'Point', coordinates }, properties: { [key]: id, value },
});

describe('a layer update keyed by a property', () => {
  it('updates the row whose property matches, and only that row', async () => {
    // A workspace of its own, loaded in its CRS (EPSG:3395) on whole metres, so its centimetre grid moves no point.
    await db.setWorkspace('update_by_property');
    await db.loadGeojson({ outputTableName: 'zones', sourceCrs: 'EPSG:3395', geojsonObject: {
      type: 'FeatureCollection', features: [zone(11, 10, [0, 0]), zone(12, 20, [100, 100]), zone(13, 30, [200, 200])],
    } });
    // The property ids are not the rows' own numbers (1, 2, 3), and the update's one feature gets the GeoJSON id of
    // the first row (autk-feature-0), so a match on any key but the property would change another row or none.
    await db.updateTable({ tableName: 'zones', strategy: 'update', idColumn: 'properties.id', data: {
      type: 'FeatureCollection', features: [zone(12, 99, [150, 50])],
    } });

    const features = (await db.getLayer('zones')).features;
    expect(features).toHaveLength(3);
    const zones = Object.fromEntries(features.map(feature => [feature.properties?.id, {
      value: feature.properties?.value, coordinates: (feature.geometry as Point).coordinates,
    }]));
    expect(zones).toEqual({
      11: { value: 10, coordinates: [0, 0] },
      12: { value: 99, coordinates: [150, 50] },
      13: { value: 30, coordinates: [200, 200] },
    });
  });

  it('updates by a property whose name holds quotes, and only the row it names', async () => {
    const key = `it's "loud"`;
    await db.setWorkspace('update_by_quoted_property');
    await db.loadGeojson({ outputTableName: 'zones', sourceCrs: 'EPSG:3395', geojsonObject: {
      type: 'FeatureCollection',
      features: [zone(11, 10, [0, 0], key), zone(12, 20, [100, 100], key), zone(13, 30, [200, 200], key)],
    } });
    await db.updateTable({ tableName: 'zones', strategy: 'update', idColumn: `properties.${key}`, data: {
      type: 'FeatureCollection', features: [zone(12, 99, [150, 50], key)],
    } });

    const features = (await db.getLayer('zones')).features;
    expect(features).toHaveLength(3);
    const zones = Object.fromEntries(features.map(feature => [feature.properties?.[key], {
      value: feature.properties?.value, coordinates: (feature.geometry as Point).coordinates,
    }]));
    expect(zones).toEqual({
      11: { value: 10, coordinates: [0, 0] },
      12: { value: 99, coordinates: [150, 50] },
      13: { value: 30, coordinates: [200, 200] },
    });
  });

  it.each([
    ['$id', 'update_by_dollar_property'],
    ['/p', 'update_by_slash_property'],
    ['zone\tid', 'update_by_tab_property'],
  ])('updates by a property named %j, read as a key and not as a JSON path', async (key, workspace) => {
    // A bare `$id` is a JSONPath to DuckDB and `/p` a JSON pointer, which reads the key `p`. Inside a quoted key DuckDB
    // decodes only `\"` and `\\`, so a key holding a tab has to reach it as it is.
    await db.setWorkspace(workspace);
    await db.loadGeojson({ outputTableName: 'zones', sourceCrs: 'EPSG:3395', geojsonObject: {
      type: 'FeatureCollection',
      features: [zone(11, 10, [0, 0], key), zone(12, 20, [100, 100], key), zone(13, 30, [200, 200], key)],
    } });
    await db.updateTable({ tableName: 'zones', strategy: 'update', idColumn: `properties.${key}`, data: {
      type: 'FeatureCollection', features: [zone(12, 99, [150, 50], key)],
    } });

    const features = (await db.getLayer('zones')).features;
    expect(features).toHaveLength(3);
    const zones = Object.fromEntries(features.map(feature => [feature.properties?.[key], {
      value: feature.properties?.value, coordinates: (feature.geometry as Point).coordinates,
    }]));
    expect(zones).toEqual({
      11: { value: 10, coordinates: [0, 0] },
      12: { value: 99, coordinates: [150, 50] },
      13: { value: 30, coordinates: [200, 200] },
    });
  });
});

describe('property-only writes', () => {
  it('applies edits to current stored properties without resubmitting stale geometry or attributes', async () => {
    await db.setWorkspace('score_changes');
    const tableName = 'lots';
    await db.loadGeojson({ outputTableName: tableName, sourceCrs: 'EPSG:3395', geojsonObject: {
      type: 'FeatureCollection', features: [zone(11, 10, [0, 0]), zone(12, 20, [100, 100])],
    } });
    const old = await db.getLayer(tableName);
    const id = Reflect.get(old.features[0], 'autkId');
    await db.updateTable({ tableName, strategy: 'update', idColumn: 'properties.id', data: {
      type: 'FeatureCollection', features: [zone(11, 44, [10, 10])],
    } });
    const current = await db.getLayer(tableName);
    const changes = [
      { op: 'set', id, path: ['compute', 'score'], value: 0.8 },
      { op: 'set', id, path: ["a.b'"], value: [null, false, '09'] },
      { op: 'unset', id, path: ['absent'] },
    ] as const;
    expect(await db.patchProperties({ tableName, changes })).toEqual({ matched: 1, changed: 1 });
    const saved = await db.getLayer(tableName);
    expect(saved.features[0].geometry).toEqual(current.features[0].geometry);
    expect(saved.features[0].properties).toEqual({ id: 11, value: 44, compute: { score: 0.8 }, "a.b'": [null, false, '09'] });
    expect(saved.features[1]).toEqual(current.features[1]);
    expect(saved.bbox).toEqual(current.bbox);
    expect(Reflect.get(saved.features[0], 'autkId')).toBe(id);
    expect(await db.patchProperties({ tableName, changes })).toEqual({ matched: 1, changed: 0 });
    expect(await db.patchProperties({ tableName, changes: [] })).toEqual({ matched: 0, changed: 0 });
    await expect(db.patchProperties({ tableName, changes: [
      { op: 'unset', id, path: ['value'] }, { op: 'unset', id: Number.MAX_SAFE_INTEGER as AutkId, path: ['value'] },
    ] })).rejects.toThrow(/target/);
    await expect(db.patchProperties({ tableName, changes: [changes[0], changes[0]] })).rejects.toThrow(/overlap/);
    // Fail after UPDATE has executed, while the isolated transaction can still roll back.
    const connection = await native.db!.connect();
    const query = connection.query.bind(connection);
    const connect = vi.spyOn(native.db!, 'connect').mockResolvedValueOnce(connection);
    vi.spyOn(connection, 'query').mockImplementation(sql => {
      if (sql === 'COMMIT') throw new Error('Injected commit failure');
      return query(sql);
    });
    try {
      await expect(db.patchProperties({ tableName, changes: [
        { op: 'unset', id, path: ['value'] },
      ] })).rejects.toThrow('Injected commit failure');
    } finally {
      connect.mockRestore();
    }
    expect(await db.getLayer(tableName)).toEqual(saved);
    await db.patchProperties({ tableName, changes: [
      { op: 'unset', id, path: ["a.b'"] }, { op: 'set', id, path: ['compute', 'score'], value: null },
    ] });
    expect((await db.getLayer(tableName)).features[0].properties).toEqual({ id: 11, value: 44, compute: { score: null } });
  });

  it('keeps relational updates separate from vector property edits', async () => {
    await db.setWorkspace('relational_score');
    await db.rawQuery({ query: 'SELECT 1 AS id, 2 AS score', output: { type: 'CREATE_TABLE', tableName: 'scores' } });
    await expect(db.patchProperties({ tableName: 'scores', changes: [] })).rejects.toThrow(/vector/);
    await db.updateTable({ tableName: 'scores', strategy: 'update', idColumn: 'id', data: [{ id: 1, score: 5 }] });
    expect(await db.rawQuery({ query: 'SELECT * FROM scores', output: { type: 'RETURN_OBJECT' } })).toEqual([{ id: 1, score: 5 }]);
  });
});
