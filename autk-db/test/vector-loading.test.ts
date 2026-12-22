import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import type { FeatureCollection, Geometry } from 'geojson';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AutkMap } from '../../autk-map/src/map';
import { ComputeRender } from '../../autk-compute/src';
import type { LayerData } from '../../autk-map/src/types-layers';
import type { LayerType } from '@urban-toolkit/autk-core';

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
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { for (const engine of engines) await engine.terminate(); vi.unstubAllGlobals(); });

const line: Geometry = { type: 'LineString', coordinates: [[0, 0], [0.001, 0.001]] };
const point: Geometry = { type: 'Point', coordinates: [0, 0] };
function collection(...geometries: (Geometry | null)[]): FeatureCollection<Geometry | null> {
  return { type: 'FeatureCollection', features: geometries.map((geometry, id) => ({
    type: 'Feature', properties: {}, id, geometry,
  })) };
}

function prepare(input: FeatureCollection<Geometry | null>, type?: LayerType, sourceCrs?: string, crs = 'EPSG:3395') {
  const map = Object.create(AutkMap.prototype);
  map._workspaceCrs = crs;
  map._layerManager = { origin: [0, 0], hasOrigin: true };
  map._ui = { refreshLayerList: vi.fn() };
  map.defaultColorMap = () => ({});
  map.createLayer = vi.fn();
  map.loadCollection('test', { collection: input, type, sourceCrs });
  const [info, , data] = map.createLayer.mock.calls[0];
  return { type: info.typeLayer, data: data as LayerData };
}

describe('vector loading across DB and map', () => {
  it('maps building tags in meters into a workspace in US survey feet', () => {
    const source = collection({ type: 'Polygon', coordinates: [[[0, 0], [100, 0], [0, 100], [0, 0]]] });
    source.features[0].properties = { height: 30 };
    const crs = '+proj=utm +zone=18 +datum=WGS84 +units=us-ft +no_defs';
    const { data } = prepare(source, 'buildings', undefined, crs);
    expect(Math.max(...data.geometry[0].position.filter((_, i) => i % 3 === 2))).toBeCloseTo(30 * 3937 / 1200);
    expect(source.features[0].properties.height).toBe(30);
  });

  it('projects nested lines once and keeps source ownership after grid rounding', async () => {
    await db.setWorkspace('nested_lines');
    const input = collection({ type: 'GeometryCollection', geometries: [
      { type: 'GeometryCollection', geometries: [line] },
    ] });
    const direct = prepare(input, undefined, 'EPSG:4326');
    const table = await db.loadGeojson({ geojsonObject: input, outputTableName: 'lines' });
    expect(table.type).toBe('polylines');
    const output = await db.getLayer(table.name);
    for (const type of [table.type, undefined]) {
      const mapped = prepare(output, type);
      expect(mapped.type).toBe(direct.type);
      const [mesh] = mapped.data.geometry;
      expect(mapped.data.components[0].featureIndex).toBe(0);
      expect(mesh.indices).toHaveLength(6);
      mesh.position.forEach((value, i) => expect(value).toBeCloseTo(direct.data.geometry[0].position[i], 2));
    }
    const layer = new ComputeRender()['triangulateLayer']({
      id: 'lines', collection: output,
    }, [0, 0], 0)!;
    expect(layer.layer.type).toBe('polylines');
    expect(layer.components!.map(mesh => mesh.featureIndex)).toEqual([0]);
    expect(Math.max(...layer.geometries[0].position)).toBeGreaterThan(110);
  });

  it('infers nested points and polygons through both loading paths', async () => {
    await db.setWorkspace('nested_families');
    const examples: [Geometry, LayerType][] = [
      [{ type: 'MultiPoint', coordinates: [[0, 0], [20, 10]] }, 'points'],
      [{ type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 0]]] }, 'polygons'],
    ];
    for (const [leaf, family] of examples) {
      const input = collection({ type: 'GeometryCollection', geometries: [
        { type: 'GeometryCollection', geometries: [leaf] },
      ] });
      const table = await db.loadGeojson({ geojsonObject: input, outputTableName: family, sourceCrs: 'EPSG:3395' });
      expect(table.type).toBe(family);
      const output = await db.getLayer(table.name);
      for (const mapped of [prepare(input), prepare(output), prepare(output, table.type)]) {
        expect(mapped.type).toBe(family);
        expect(mapped.data.components[0].featureIndex).toBe(0);
        if (family === 'points') expect(mapped.data.pointInstanceCount).toBe(2);
        else expect(mapped.data.geometry[0].indices).toHaveLength(3);
      }
    }
  });

  it('exports mixed rows in either order and preserves explicit roles', async () => {
    await db.setWorkspace('mixed_rows');
    for (const input of [collection(point, line), collection(line, point)]) {
      const table = await db.loadGeojson({ geojsonObject: input, outputTableName: 'mixed' + input.features[0].geometry!.type });
      expect(table.type).toBeUndefined();
      const output = await db.getLayer(table.name);
      expect(output.features).toHaveLength(2);
      for (const source of [input, output]) expect(() => prepare(source)).toThrow(/mixed geometry/);
    }
    expect(db.getLayersMetadata()).toHaveLength(0);
    const roads = await db.loadGeojson({ geojsonObject: collection(line), outputTableName: 'roads', layerType: 'roads' });
    expect(roads.type).toBe('roads');
  });

  it('keeps empty and all-null rows without establishing a workspace extent', async () => {
    await db.setWorkspace('nullable_rows');
    for (const input of [collection(), collection(null), collection({ type: 'GeometryCollection', geometries: [] })]) {
      expect(() => prepare(input)).toThrow(/empty/);
      const table = await db.loadGeojson({ geojsonObject: input, outputTableName: 'unlocated' });
      expect(table.type).toBeUndefined();
      expect(table.boundingBox).toBeUndefined();
      const output = await db.getLayer(table.name);
      expect(output.bbox).toBeUndefined();
      expect(output.features).toMatchObject(input.features);
    }
    const located = await db.loadGeojson({ geojsonObject: collection(line), outputTableName: 'located' });
    expect(located.boundingBox).toBeDefined();
    expect((await db.getLayer('located')).features).toHaveLength(1);
  });

  it('retains properties and identities through projection, clipping and partial updates', async () => {
    await db.setWorkspace('nullable_clip');
    const area: Geometry = { type: 'Polygon', coordinates: [[[-1,-1], [1,-1], [1,1], [-1,1], [-1,-1]]] };
    await db.loadGeojson({ geojsonObject: collection(area), outputTableName: 'boundary' });
    const input = collection(null, line, null, { type: 'Point', coordinates: [2, 2] });
    input.features[0].properties = { label: 'unlocated' };
    await db.loadGeojson({ geojsonObject: input, outputTableName: 'items',
      boundingBox: { minLon: -1000, minLat: -1000, maxLon: 1000, maxLat: 1000 } });
    const output = await db.getLayer('items');
    expect(output.features).toHaveLength(3);
    expect(output.features.filter(f => !f.geometry)).toMatchObject([input.features[0], input.features[2]]);
    expect(prepare(output).data.components.map(chunk => chunk.featureIndex)).toEqual([1]);
    const patch = collection(null);
    patch.features[0].id = 1;
    const updated = await db.updateTable({ strategy: 'update', idColumn: 'geojson_id', tableName: 'items', data: patch });
    expect(updated.type).toBeUndefined();
    expect(updated.boundingBox).toBeUndefined();
    const allNull = await db.getLayer('items');
    expect(allNull.features.every(f => f.geometry === null)).toBe(true);
    expect(allNull.features.map(f => Reflect.get(f, 'autkId'))).toEqual(output.features.map(f => Reflect.get(f, 'autkId')));
  });

  it('preserves in-bounds rows when the display role only selects polygons', async () => {
    await db.setWorkspace('role_clip');
    const area: Geometry = { type: 'Polygon', coordinates: [[[-10,-10], [10,-10], [10,10], [-10,10], [-10,-10]]] };
    const path: Geometry = { type: 'LineString', coordinates: [[-2,0], [2,0]] };
    await db.loadGeojson({ geojsonObject: collection(area), outputTableName: 'boundary', sourceCrs: 'EPSG:3395' });
    await db.loadGeojson({ geojsonObject: collection(null, point, path, area), outputTableName: 'mixed',
      layerType: 'polygons', sourceCrs: 'EPSG:3395' });
    const output = await db.getLayer('mixed');
    expect(output.features.map(f => f.geometry?.type)).toEqual([undefined, 'Point', 'LineString', 'Polygon']);
    expect(prepare(output, 'polygons').data.components.filter(g => g.nTriangles).map(g => g.featureIndex)).toEqual([3]);
  });

  it('does not use a cleared polygon table as an empty mask', async () => {
    await db.setWorkspace('cleared_mask');
    const area: Geometry = { type: 'Polygon', coordinates: [[[-10,-10], [10,-10], [10,10], [-10,10], [-10,-10]]] };
    await db.loadGeojson({ geojsonObject: collection(area), outputTableName: 'boundary', sourceCrs: 'EPSG:3395' });
    await db.updateTable({ tableName: 'boundary', strategy: 'replace', data: collection(null) });
    await db.loadGeojson({ geojsonObject: collection(point), outputTableName: 'places', sourceCrs: 'EPSG:3395' });
    expect((await db.getLayer('places')).features).toHaveLength(1);
  });

  it('refreshes inferred types on replacement and retains explicit types', async () => {
    await db.setWorkspace('empty_replace');
    for (const role of [undefined, 'roads'] as const) {
      const tableName = role ?? 'inferred';
      await db.loadGeojson({ geojsonObject: collection(), layerType: role, outputTableName: tableName });
      const replace = (data: FeatureCollection<Geometry | null>) => db.updateTable({ tableName, strategy: 'replace', data });
      expect((await replace(collection(null, { type: 'LineString', coordinates: [[0, 0], [20, 20]] }))).type).toBe(role ?? 'polylines');
      expect((await replace(collection())).type).toBe(role);
      expect((await db.getLayer(tableName)).features).toEqual([]);
    }
  });

  it('preserves independent points and nulls in a building table and rejects invalid parts atomically', async () => {
    await db.setWorkspace('building_rows');
    const polygon: Geometry = { type: 'Polygon', coordinates: [[[0,0], [10,0], [10,10], [0,0]]] };
    const input = collection(point, null, polygon);
    input.features[2].properties = { height: 10 };
    const load = (data: typeof input) => db.loadGeojson({ geojsonObject: data, layerType: 'buildings',
      outputTableName: 'blocks', sourceCrs: 'EPSG:3395' });
    await load(input);
    await expect(load(collection({ type: 'GeometryCollection', geometries: [polygon, point] }))).rejects.toThrow(/unsupported part/);
    const output = await db.getLayer('blocks');
    expect(output.features.map(f => f.geometry?.type)).toEqual(['Point', undefined, 'GeometryCollection']);
    const { data } = prepare(output, 'buildings');
    const compute = new ComputeRender()['triangulateLayer']({ id: 'blocks', type: 'buildings', collection: output }, [0, 0], 0);
    expect(data.components.map(component => component.featureIndex)).toEqual([2]);
    expect(compute.components).toEqual(data.components);
    expect(compute.geometries).toEqual(data.geometry);
  });

  it('rejects invalid geometry and layer types before overwriting an existing table', async () => {
    await db.setWorkspace('invalid_rows');
    const outputTableName = 'original';
    await db.loadGeojson({ geojsonObject: collection(line), outputTableName });
    const invalid = collection({ type: 'GeometryCollection', geometries: [{ type: 'Bogus' } as unknown as Geometry] });
    expect(() => prepare(invalid, 'roads')).toThrow(/Invalid GeoJSON geometry/);
    await expect(db.loadGeojson({ geojsonObject: invalid, outputTableName })).rejects.toThrow(/Invalid GeoJSON geometry/);
    await expect(db.loadGeojson({ geojsonObject: collection(line), outputTableName, layerType: 'bad' as LayerType }))
      .rejects.toThrow(/unknown layer type/);
    expect((await db.getLayer(outputTableName)).features).toHaveLength(1);
  });
});

describe('GeoJSON keys across vector writes', () => {
  const tableName = 'keys';
  function rows(...ids: (string | number | undefined)[]) {
    const data = collection(...ids.map(() => point));
    data.features.forEach((feature, i) => {
      feature.id = ids[i];
      feature.properties = { value: i };
    });
    return data;
  }

  const load = (geojsonObject: ReturnType<typeof rows>) =>
    db.loadGeojson({ outputTableName: tableName, geojsonObject, sourceCrs: 'EPSG:3395' });
  const replace = (data: ReturnType<typeof rows>) => db.updateTable({ tableName, strategy: 'replace', data });
  const update = (data: ReturnType<typeof rows>, idColumn = 'geojson_id') =>
    db.updateTable({ tableName, strategy: 'update', idColumn, data });

  it('reserves later keys and updates numeric and string zero independently', async () => {
    await db.setWorkspace('typed_keys');
    for (const write of [load, replace]) {
      const input = rows(undefined, 'autk-feature-0', 'autk-feature-0-generated', 0, '0');
      await write(input);
      const before = await db.getLayer(tableName);
      expect(before.features.map(f => f.id)).toEqual([
        'autk-feature-0-generated-generated', 'autk-feature-0', 'autk-feature-0-generated', 0, '0',
      ]);
      await update(rows('0', 0));
      const after = await db.getLayer(tableName);
      expect(after.features.map(f => f.properties?.value)).toEqual([0, 1, 2, 1, 0]);
      const identities = (data: typeof before) => data.features.map(f => [f.id, Reflect.get(f, 'autkId')]);
      expect(identities(after)).toEqual(identities(before));
    }
  });

  it('preserves rows and metadata on rejected imports, replacements and updates', async () => {
    await db.setWorkspace('rejected_keys');
    const original = rows(0, '0');
    original.features[0].properties = { value: 99 };
    await load(original);
    const before = await db.getLayer(tableName);
    const metadata = structuredClone(db.getTablesMetadata());
    async function unchanged() {
      expect(db.getTablesMetadata()).toEqual(metadata);
      expect(await db.getLayer(tableName)).toEqual(before);
    }
    for (const write of [load, replace, update]) {
      for (const id of [0, '0']) {
        await expect(write(rows(id, id))).rejects.toThrow(/Duplicate GeoJSON feature ID/);
        await unchanged();
      }
      for (const id of [NaN, Infinity, -Infinity]) {
        await expect(write(rows(0, id))).rejects.toThrow(/Invalid GeoJSON feature ID at index 1/);
        await unchanged();
      }
    }
    for (const key of ['id', 'geojson_id']) {
      await expect(update(rows(1, undefined), key)).rejects.toThrow(`Feature ID is required for an update by ${key} at index 1`);
      await unchanged();
    }
  });
});
