import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Geometry } from 'geojson';
import type { LayerType } from '@urban-toolkit/autk-core';
import { AutkDb } from '@urban-toolkit/autk-db';
import { collection, line, point } from '../../../../autk-db/test/fixtures/vectors';
import { prepare } from '../../../../autk-map/test/fixtures/prepare-vector';
import { ComputeRender } from '@urban-toolkit/autk-compute';

const db = new AutkDb();
beforeAll(() => db.init(), 120_000);
afterAll(() => db.destroy());

describe('DB vector exports in Map and Compute', () => {
  it('projects nested lines once and keeps source ownership after grid rounding', async () => {
    await db.setWorkspace('nested_lines');
    const input = collection({ type: 'GeometryCollection', geometries: [
      { type: 'GeometryCollection', geometries: [line] },
    ] });
    const direct = prepare(input, undefined, 'EPSG:4326');
    const table = await db.loadGeojson({ geojsonObject: input, outputTableName: 'lines' });
    const output = await db.getLayer(table.name);
    for (const type of [table.type, undefined]) {
      const mapped = prepare(output, type);
      expect(mapped.type).toBe(direct.type);
      const [mesh] = mapped.data.geometry;
      expect(mapped.data.components[0].autkId).toBe(Reflect.get(output.features[0], 'autkId'));
      expect(mesh.indices).toHaveLength(6);
      mesh.position.forEach((value, i) => expect(value).toBeCloseTo(direct.data.geometry[0].position[i], 2));
    }
    const layer = new ComputeRender()['triangulateLayer']({
      id: 'lines', collection: output,
    }, [0, 0], 0)!;
    expect(layer.layer.type).toBe('polylines');
    expect(layer.components!.map(mesh => mesh.autkId)).toEqual([Reflect.get(output.features[0], 'autkId')]);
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
      const output = await db.getLayer(table.name);
      for (const mapped of [prepare(input), prepare(output), prepare(output, table.type)]) {
        expect(mapped.type).toBe(family);
        expect(mapped.data.components[0].autkId).toBe(Reflect.get(output.features[0], 'autkId'));
        if (family === 'points') expect(mapped.data.pointInstanceCount).toBe(2);
        else expect(mapped.data.geometry[0].indices).toHaveLength(3);
      }
    }
  });

  it('requires an explicit role for mixed input before and after storage', async () => {
    await db.setWorkspace('mixed_rows');
    for (const input of [collection(point, line), collection(line, point)]) {
      const table = await db.loadGeojson({ geojsonObject: input, outputTableName: 'mixed' + input.features[0].geometry!.type });
      const output = await db.getLayer(table.name);
      for (const source of [input, output]) expect(() => prepare(source)).toThrow(/mixed geometry/);
    }
  });

  it('maps only located rows and keeps their source IDs', async () => {
    await db.setWorkspace('nullable_rows');
    await db.loadGeojson({ geojsonObject: collection(null, line, null), outputTableName: 'items' });
    const output = await db.getLayer('items');
    expect(prepare(output).data.components.map(chunk => chunk.autkId)).toEqual([Reflect.get(output.features[1], 'autkId')]);
  });

  it('keeps the polygon ID when other geometry families are present', async () => {
    await db.setWorkspace('role_clip');
    const area: Geometry = { type: 'Polygon', coordinates: [[[-10,-10], [10,-10], [10,10], [-10,10], [-10,-10]]] };
    const path: Geometry = { type: 'LineString', coordinates: [[-2,0], [2,0]] };
    await db.loadGeojson({ geojsonObject: collection(area), outputTableName: 'boundary', sourceCrs: 'EPSG:3395' });
    await db.loadGeojson({ geojsonObject: collection(null, point, path, area), outputTableName: 'mixed',
      layerType: 'polygons', sourceCrs: 'EPSG:3395' });
    const output = await db.getLayer('mixed');
    expect(prepare(output, 'polygons').data.components.filter(g => g.nTriangles).map(g => g.autkId)).toEqual([Reflect.get(output.features[3], 'autkId')]);
  });

  it('produces the same building mesh in both renderers', async () => {
    await db.setWorkspace('building_rows');
    const polygon: Geometry = { type: 'Polygon', coordinates: [[[0,0], [10,0], [10,10], [0,0]]] };
    const input = collection(point, null, polygon);
    input.features[2].properties = { height: 10 };
    await db.loadGeojson({ geojsonObject: input, layerType: 'buildings',
      outputTableName: 'blocks', sourceCrs: 'EPSG:3395' });
    const output = await db.getLayer('blocks');
    const { data } = prepare(output, 'buildings');
    const compute = new ComputeRender()['triangulateLayer']({ id: 'blocks', type: 'buildings', collection: output }, [0, 0], 0)!;
    expect(data.components.map(component => component.autkId)).toEqual([Reflect.get(output.features[2], 'autkId')]);
    expect(compute.components).toEqual(data.components);
    expect(compute.geometries).toEqual(data.geometry);
  });
});
