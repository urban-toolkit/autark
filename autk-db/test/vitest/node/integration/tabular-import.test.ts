import { describe, expect, it, vi } from 'vitest';
import { useDatabase } from '../../../fixtures/database';
import { isRenderableTable, isVectorFeatureCollection, isVectorTable } from '../../../../src';

const db = useDatabase();
const grid = { crs: 'EPSG:4326', precisionGrid: 1e-7 };

describe.each(['csv', 'json'] as const)('%s spatial import', source => {
  function load(...shapes: string[]) {
    const options = { outputTableName: 'features', geometryColumns: { wktColumnName: 'shape' } };
    return source === 'csv'
      ? db.loadCsv({ ...options, csvObject: [['shape'], ...shapes.map(shape => [shape])] })
      : db.loadJson({ ...options, jsonObject: shapes.map(shape => ({ shape })) });
  }

  it.each([
    ['points', 'POINT (1 2)', 'MULTIPOINT ((2 3), (4 5))'],
    ['polylines', 'LINESTRING (0 0, 1 2)', 'MULTILINESTRING ((1 1, 2 2), (3 3, 4 4))'],
    ['polygons', 'POLYGON ((0 0, 2 0, 2 2, 0 0))', 'MULTIPOLYGON (((3 3, 5 3, 5 5, 3 3)))'],
  ])('infers %s from simple and multipart WKT', async (family, single, multi) => {
    await db.setWorkspace(source + '_' + family, grid);
    const table = await load(single, multi);
    expect(table.type).toBe(family);
    expect(isRenderableTable(table) && isVectorTable(table)).toBe(true);
    const layer = await db.getLayer(table.name);
    expect(layer.features).toHaveLength(2);
    expect(isVectorFeatureCollection(layer)).toBe(true);
  });

  it('rolls back a mixed-family import and accepts a later import under the same name', async () => {
    await db.setWorkspace(source + '_rollback', grid);
    await expect(load('POINT (0 0)', 'LINESTRING (0 0, 1 1)')).rejects.toThrow(/mixed geometry families/);
    expect(db.getTablesMetadata()).toEqual([]);
    await load('POINT (1 2)', 'POINT (3 4)');
    expect((await db.getLayer('features')).features).toHaveLength(2);
  });

  it('reads default coordinate columns from a URL and leaves the table intact after HTTP failure', async () => {
    await db.setWorkspace(source + '_download', grid);
    const body = source === 'csv' ? 'Latitude,Longitude\n12,34' : '[{"Latitude":12,"Longitude":34}]';
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(body))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const options = { outputTableName: 'points', geometryColumns: true as const };
    const url = '/points.' + source;
    const download = () => source === 'csv'
      ? db.loadCsv({ ...options, csvFileUrl: url })
      : db.loadJson({ ...options, jsonFileUrl: url });
    await download();
    expect(fetch).toHaveBeenCalledWith(url);
    await expect(download()).rejects.toThrow(/503/);
    expect((await db.getLayer('points')).features[0].geometry).toEqual({ type: 'Point', coordinates: [34, 12] });
  });
});
