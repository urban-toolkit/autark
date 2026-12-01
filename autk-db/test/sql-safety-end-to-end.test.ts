import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { writeArrayBuffer } from 'geotiff';
import { encodeBuildingPbf, syntheticElements } from './fixtures/building-pipeline';
import { qualifySqlTable, quoteSqlIdentifier, quoteSqlLiteral } from '../src/utils';

const engines = vi.hoisted(() => [] as AsyncDuckDB[]);
vi.mock('../src/duckdb', () => ({ loadDb: async () => {
  const { loadDb } = await import('../src/duckdb-node');
  const engine = await loadDb(); engines.push(engine); return engine;
} }));
import { AutkDb } from '../src/db';

let db: AutkDb;
let conn: any;
let serial = 0;
const name = `select.雪'"; DROP TABLE main.guard; --`;
const key = `value'"; DROP TABLE guard; --`;
const points: FeatureCollection = { type: 'FeatureCollection', features: [0, 2].map(x => ({
  type: 'Feature', id: x, properties: { [key]: x + 1 }, geometry: { type: 'Point', coordinates: [x, x] },
})) };
beforeAll(async () => {
  vi.stubGlobal('self', globalThis);
  db = new AutkDb(); await db.init(); conn = (db as any).conn;
  await conn.query('CREATE TABLE main.guard AS SELECT 42 AS value');
}, 120_000);
beforeEach(async () => { await db.setWorkspace(`schema.雪'";--${++serial}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 }); });
afterEach(async () => {
  vi.restoreAllMocks();
  expect((await conn.query('SELECT value FROM main.guard')).toArray()[0].value).toBe(42);
});
afterAll(async () => { await conn?.close(); for (const engine of engines) await engine.terminate(); vi.unstubAllGlobals(); });

describe('SQL boundaries through the public database API', () => {
  it.each(["quote'", "backslash\\'; DROP TABLE main.guard; --", 'line\nbreak', '雪";--'])('round-trips SQL literal %j without interpreting its contents', async value => {
    const rows = (await conn.query(`SELECT ${quoteSqlLiteral(value)} AS value`)).toArray();
    expect(rows[0].value).toBe(value);
  });

  it('loads CSV coordinate columns, quotes its index name, exports and drops exactly the requested table', async () => {
    await db.loadCsv({ outputTableName: name, sourceCrs: 'EPSG:4326', csvObject: [[key, 'latitude', 'longitude'], [7, 1, 1]],
      geometryColumns: { latColumnName: 'latitude', longColumnName: 'longitude' } });
    expect((await db.getLayer(name)).features[0].properties?.[key]).toBe(7);
    expect(await db.getBoundingBoxFromLayer(name)).toEqual({ minLon: 1, minLat: 1, maxLon: 1, maxLat: 1 });
    await db.removeLayer(name);
    expect(db.getTablesMetadata()).toHaveLength(0);
  });

  it('loads JSON WKT columns with quoted names and creates its spatial index', async () => {
    await db.loadJson({ outputTableName: name, jsonObject: [{ [key]: 'POINT (1 1)' }], sourceCrs: 'EPSG:4326', geometryColumns: { wktColumnName: key } });
    expect((await db.getLayer(name)).features[0].geometry).toEqual({ type: 'Point', coordinates: [1, 1] });
  });

  it('replaces and upserts data using quoted table, staging, and direct ID-column names', async () => {
    await db.loadJson({ outputTableName: name, jsonObject: [{ [key]: 1, value: 'old' }] });
    await db.updateTable({ tableName: name, strategy: 'update', idColumn: key, data: [{ [key]: 1, value: 'updated' }, { [key]: 2, value: 'new' }] });
    expect(await db.getTable(name)).toEqual([{ [key]: 1, value: 'updated' }, { [key]: 2, value: 'new' }]);
    await db.updateTable({ tableName: name, strategy: 'replace', data: [{ [key]: 3, value: 'replaced' }] });
    expect(await db.getTable(name)).toEqual([{ [key]: 3, value: 'replaced' }]);
  });

  it('normalizes, clips, updates, replaces, and exports GeoJSON with statement-shaped table names', async () => {
    await db.loadGeojson({ outputTableName: name, geojsonObject: points });
    const update: FeatureCollection = { ...points, features: [{ ...points.features[0], properties: { [key]: 99 } }] };
    await db.updateTable({ tableName: name, strategy: 'update', idColumn: 'geojson_id', data: update });
    expect((await db.getLayer(name)).features.find(feature => feature.id === 0)?.properties?.[key]).toBe(99);
    await db.updateTable({ tableName: name, strategy: 'replace', data: points });
    await db.loadGeojson({ outputTableName: 'later.layer', geojsonObject: points });
    expect((await db.getLayer(name)).features).toHaveLength(2);
    expect((await db.getLayer('later.layer')).features).toHaveLength(2);
  });

  it.each([false, true])('joins and normalizes literal table/property keys with NEAR=%s', async near => {
    await db.loadGeojson({ outputTableName: 'root', geojsonObject: points });
    await db.loadGeojson({ outputTableName: name, geojsonObject: points });
    await db.spatialQuery({ tableRootName: 'root', tableJoinName: name, ...(near ? { near: { distance: 0 } } : {}),
      groupBy: [{ column: key, aggregateFn: 'sum', normalize: true }] });
    const features = (await db.getLayer('root')).features;
    expect(features.map(feature => feature.properties?.sjoin.sum[`${name}.${key}`])).toEqual([1, 3]);
    expect(features.map(feature => feature.properties?.sjoin.sum[`${name}.${key}_norm`])).toEqual([0, 1]);
  });

  it('builds, joins, and exports a raster heatmap with a statement-shaped output name', async () => {
    await db.loadGeojson({ outputTableName: 'readings', geojsonObject: points });
    await db.buildHeatmap({ tableJoinName: 'readings', outputTableName: name, near: { distance: 2 }, grid: { rows: 1, columns: 1 },
      groupBy: [{ column: key, aggregateFn: 'sum', normalize: true }] });
    expect((await db.getRaster(name)).features[0].properties?.rasterResX).toBe(1);
    await db.spatialQuery({ tableRootName: 'readings', tableJoinName: name, near: { distance: 2 }, groupBy: [{ column: '*', aggregateFn: 'count' }] });
    expect((await db.getLayer('readings')).features[0].properties?.sjoin.count[name]).toBe(1);
  });

  it('loads GeoTIFF metadata and exports it using independently quoted schema/table names', async () => {
    const buffer = writeArrayBuffer(new Float32Array([1, 2, 3, 4]), { width: 2, height: 2,
      BitsPerSample: [32], SampleFormat: [3], SamplesPerPixel: 1, GeographicTypeGeoKey: 4326,
      ModelTiepoint: [0, 0, 0, 0, 2, 0], ModelPixelScale: [1, 1, 0] });
    await db.loadGeoTiff({ geotiffArrayBuffer: buffer, outputTableName: name });
    expect((await db.getRaster(name)).bbox).toEqual([0, 0, 2, 2]);
  });

  it('imports OSM surface, buildings, and tag sets from PBF through quoted intermediate names', async () => {
    const bytes = await encodeBuildingPbf(syntheticElements);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(bytes)));
    await db.loadOsm({ outputTableName: name, pbfFileUrl: '/fixture.pbf', queryArea: { geocodeArea: 'Fixture', areas: ['Test District'] },
      autoLoadLayers: { layers: ['surface', 'buildings'] }, tagSets: [{ name: 'parts', type: 'polygons', tags: [{ key: 'building:part', value: 'yes' }] }] });
    expect((await db.getLayer(`${name}_surface`)).features.length).toBeGreaterThan(0);
    expect((await db.getLayer(`${name}_buildings`)).features.length).toBeGreaterThan(0);
    expect((await db.getLayer(`${name}_parts_polygons`)).features.length).toBeGreaterThan(0);
  });

  it('does not execute SQL-shaped CRS, delimiter, or geometry-column values', async () => {
    const payload = "EPSG:4326'); DROP TABLE main.guard; --";
    await expect(db.loadGeojson({ outputTableName: name, geojsonObject: points, sourceCrs: payload })).rejects.toThrow();
    await expect(db.loadCsv({ outputTableName: name, csvObject: [['lat', 'lon'], [1, 1]], delimiter: "'); DROP TABLE main.guard; --" })).rejects.toThrow();
    await expect(db.loadJson({ outputTableName: name, jsonObject: [{ lat: 1, lon: 1 }], geometryColumns: { wktColumnName: 'lat); DROP TABLE main.guard; --' } })).rejects.toThrow();
  });

  it('preserves the active schema, registry, and existing table when a quoted import fails', async () => {
    await db.loadGeojson({ outputTableName: name, geojsonObject: points });
    const schema = db.getCurrentWorkspace();
    const workspaces = db.getWorkspaces();
    const metadata = structuredClone(db.getTablesMetadata());
    await expect(db.loadGeojson({ outputTableName: name, geojsonObject: points,
      sourceCrs: "EPSG:4326'); DROP TABLE main.guard; --" })).rejects.toThrow();
    expect(db.getCurrentWorkspace()).toBe(schema);
    expect(db.getWorkspaces()).toEqual(workspaces);
    expect(db.getTablesMetadata()).toEqual(metadata);
    expect((await conn.query('SELECT current_schema() AS name')).toArray()[0].name).toBe(schema);
    expect((await db.getLayer(name)).features).toHaveLength(2);
  });

  it('rejects invalid OSM layer tokens before acquisition or SQL mutation', async () => {
    const query = vi.spyOn(conn, 'query');
    const fetch = vi.spyOn(globalThis, 'fetch');
    await expect(db.loadOsm({ queryArea: { bbox: [0, 0, 1, 1] }, autoLoadLayers: { layers: ['roads; DROP TABLE main.guard' as any] } })).rejects.toThrow(/OSM layers/);
    expect(query).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('creates and updates raw-query outputs with literal dotted and quoted column names', async () => {
    await db.rawQuery({ query: `SELECT 1 AS ${quoteSqlIdentifier(key)}`, output: { type: 'CREATE_TABLE', tableName: name } });
    await db.updateTable({ tableName: name, strategy: 'update', idColumn: key, data: [{ [key]: 1 }, { [key]: 2 }] });
    expect(await db.getTable(name)).toEqual([{ [key]: 1 }, { [key]: 2 }]);
    expect((await conn.query(`SELECT COUNT(*)::INTEGER AS n FROM ${qualifySqlTable(db.getCurrentWorkspace(), name)}`)).toArray()[0].n).toBe(2);
  });
});
