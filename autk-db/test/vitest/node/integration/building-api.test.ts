import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { useDatabase } from '../../../fixtures/database';
import { DEFAULT_WORKSPACE_CRS } from '../../../../src/consts';

const db = useDatabase();

const buildings: FeatureCollection = { type: 'FeatureCollection', features: [{
  type: 'Feature', id: 'building-a',
  geometry: { type: 'GeometryCollection', geometries: [
    { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
    { type: 'Polygon', coordinates: [[[5, 0], [15, 0], [15, 10], [5, 10], [5, 0]]] },
  ] },
  properties: { height: 12, parts: [{ geometryIndex: 1, height: 25 }] },
}] };

// Exercises the real public API, workspace constraints and registry, without browser/GPU.
describe('public building feature API', () => {
  it('keeps one stored/exported building and reports counts 8 and 1 in opposite directions', async () => {
    await db.setWorkspace('matches');
    await db.loadGeojson({ geojsonObject: buildings, outputTableName: 'buildings', layerType: 'buildings',
      sourceCrs: DEFAULT_WORKSPACE_CRS });
    const points: FeatureCollection = { type: 'FeatureCollection', features: Array.from({ length: 8 }, (_, i) => ({
      type: 'Feature', id: `point-${i}`, geometry: { type: 'Point', coordinates: [i < 3 ? 2 : 12, 5] }, properties: {},
    })) };
    await db.loadGeojson({ geojsonObject: points, outputTableName: 'points', layerType: 'points',
      sourceCrs: DEFAULT_WORKSPACE_CRS });
    await db.spatialQuery({ tableRootName: 'buildings', tableJoinName: 'points', groupBy: [{ column: '*', aggregateFn: 'count' }] });
    const output = await db.getLayer('buildings');
    expect(output.features).toHaveLength(1);
    expect(output.features[0].id).toBe('building-a');
    expect((await (db as any).conn.query(`SELECT ST_Equals(geometry,
      ST_GeomFromGeoJSON('${JSON.stringify(buildings.features[0].geometry)}')) same_geometry FROM matches.buildings`)).toArray()[0].same_geometry).toBe(true);
    expect(output.features[0].properties?.sjoin.count.points).toBe(8);
    expect(output.features[0].properties?.parts).toEqual([{ geometryIndex: 1, height: 25 }]);
    expect(await db.getTable('buildings')).toHaveLength(1);
    expect(db.getTablesMetadata().find(table => table.name === 'buildings')?.columns.some(column => column.name === 'agg_geometry')).toBe(false);

    await db.loadGeojson({ outputTableName: 'overlap', layerType: 'points', sourceCrs: DEFAULT_WORKSPACE_CRS,
      geojsonObject: { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'overlap-point',
        geometry: { type: 'Point', coordinates: [7, 5] }, properties: {} }] } });
    await db.spatialQuery({ tableRootName: 'overlap', tableJoinName: 'buildings', groupBy: [{ column: '*', aggregateFn: 'count' }] });
    expect((await db.getLayer('overlap')).features[0].properties?.sjoin.count.buildings).toBe(1);
  });

  it('accepts an empty filtered building layer without making it the workspace crop mask', async () => {
    await db.setWorkspace('empty');
    const empty = await db.loadGeojson({
      outputTableName: 'empty', geojsonObject: buildings, sourceCrs: DEFAULT_WORKSPACE_CRS,
      layerType: 'buildings', boundingBox: { minLon: 100, minLat: 100, maxLon: 101, maxLat: 101 },
    });
    expect(empty.boundingBox).toBeUndefined();
    expect((await db.getLayer('empty')).features).toEqual([]);
    await db.loadGeojson({
      outputTableName: 'first_nonempty', sourceCrs: DEFAULT_WORKSPACE_CRS,
      geojsonObject: { type: 'FeatureCollection', features: [{
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [4, 5] },
      }] },
    });
    await db.loadGeojson({ outputTableName: 'buildings', geojsonObject: buildings, sourceCrs: DEFAULT_WORKSPACE_CRS, layerType: 'buildings' });
    expect((await db.getLayer('buildings')).features).toHaveLength(1);
    expect((await (db as any).conn.query(`SELECT ST_Equals(geometry,
      ST_GeomFromGeoJSON('${JSON.stringify(buildings.features[0].geometry)}')) same_geometry FROM empty.buildings`)).toArray()[0].same_geometry).toBe(true);
  });

  it('updates by public ID, preserves indexed attributes and does not multiply features after repeated joins', async () => {
    await db.setWorkspace('updates');
    await db.loadGeojson({ geojsonObject: buildings, outputTableName: 'buildings', layerType: 'buildings',
      sourceCrs: DEFAULT_WORKSPACE_CRS });
    const input = structuredClone(buildings);
    input.features[0].properties = { height: 20, parts: [{ geometryIndex: 1, height: 35 }] };
    await db.updateTable({ tableName: 'buildings', strategy: 'update', idColumn: 'geojson_id', data: input });
    const output = await db.getLayer('buildings');
    expect(output.features[0].id).toBe('building-a');
    expect(output.features[0].properties?.parts).toEqual([{ geometryIndex: 1, height: 35 }]);
    expect((await (db as any).conn.query(`SELECT ST_Equals(geometry,
      ST_GeomFromGeoJSON('${JSON.stringify(buildings.features[0].geometry)}')) same_geometry FROM updates.buildings`)).toArray()[0].same_geometry).toBe(true);

    await db.loadGeojson({ outputTableName: 'points', layerType: 'points', sourceCrs: DEFAULT_WORKSPACE_CRS,
      geojsonObject: { type: 'FeatureCollection', features: [{ type: 'Feature', id: 42,
        geometry: { type: 'Point', coordinates: [7, 5] }, properties: { value: 3 } }] } });
    for (let i = 0; i < 2; i++) await db.spatialQuery({ tableRootName: 'buildings', tableJoinName: 'points' });
    const joined = await db.getLayer('buildings');
    expect(joined.features).toHaveLength(1);
    expect(joined.features[0].properties?.sjoin.matches).toEqual([{ id: 42, properties: { value: 3 } }]);
    expect(joined.features[0].properties?.parts).toEqual([{ geometryIndex: 1, height: 35 }]);
    expect(await db.getTable('buildings')).toHaveLength(1);
  });
});
