import { describe, expect, it } from 'vitest';
import type { FeatureCollection, Geometry } from 'geojson';
import type { LayerType } from '@urban-toolkit/autk-core';
import { useDatabase } from '../../../fixtures/database';
import { collection, line, point } from '../../../fixtures/vectors';

const db = useDatabase();

describe('GeoJSON import and export', () => {
  it('projects nested lines once and keeps source ownership after grid rounding', async () => {
    await db.setWorkspace('nested_lines');
    const input = collection({ type: 'GeometryCollection', geometries: [
      { type: 'GeometryCollection', geometries: [line] },
    ] });
    const table = await db.loadGeojson({ geojsonObject: input, outputTableName: 'lines' });
    expect(table.type).toBe('polylines');
    const output = await db.getLayer(table.name);
    // EPSG:3395 at 0.001 degrees, rounded to the default centimeter grid.
    expect(output.bbox).toEqual([0, 0, 111.32, 110.57]);
    expect(output.features.map(f => f.id)).toEqual([0]);
    expect(line.coordinates[1]).toEqual([0.001, 0.001]);
  });

  it('infers nested points and polygons on import', async () => {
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
      const outer = output.features[0].geometry;
      if (outer?.type !== 'GeometryCollection' || outer.geometries[0].type !== 'GeometryCollection') {
        throw new Error('Expected two nested collections');
      }
      const geometry = outer.geometries[0].geometries[0];
      if (family === 'points') {
        expect(geometry).toEqual(leaf);
      } else {
        if (geometry.type !== 'Polygon') throw new Error('Expected a polygon');
        // DuckDB may change ring orientation and starting vertex.
        const [ring] = geometry.coordinates;
        expect(ring).toHaveLength(4);
        expect(ring[0]).toEqual(ring[3]);
        expect(ring.slice(0, 3)).toEqual(expect.arrayContaining([[0, 0], [10, 0], [10, 10]]));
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
    }
    expect(db.getLayersMetadata()).toHaveLength(0);
    const roads = await db.loadGeojson({ geojsonObject: collection(line), outputTableName: 'roads', layerType: 'roads' });
    expect(roads.type).toBe('roads');
  });

  it('keeps empty and all-null rows without establishing a workspace extent', async () => {
    await db.setWorkspace('nullable_rows');
    for (const input of [collection(), collection(null), collection({ type: 'GeometryCollection', geometries: [] })]) {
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
  });

  it('rejects invalid geometry and layer types before overwriting an existing table', async () => {
    await db.setWorkspace('invalid_rows');
    const outputTableName = 'original';
    await db.loadGeojson({ geojsonObject: collection(line), outputTableName });
    const invalid = collection({ type: 'GeometryCollection', geometries: [{ type: 'Bogus' } as unknown as Geometry] });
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
