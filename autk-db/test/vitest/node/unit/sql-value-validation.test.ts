import { describe, expect, it, vi } from 'vitest';
import { qualifySqlTable, quoteSqlIdentifier, quoteSqlLiteral, sqlEnvelope, sqlNumber } from '../../../../src/utils';
import { getRasterStoreKey } from '../../../../src/raster-store';
import { LOAD_LAYER_FROM_FEATURE_COLLECTION_QUERY } from '../../../../src/use-cases/load-geojson/queries';
import { LOAD_LAYER_QUERY } from '../../../../src/use-cases/load-osm-layer/queries';
import { SPATIAL_JOIN_QUERY } from '../../../../src/use-cases/spatial-join/queries';
import { BuildHeatmapUseCase } from '../../../../src/use-cases/build-heatmap/use-case';

const box = { minLon: 0, minLat: 0, maxLon: 1, maxLat: 1 };
describe('SQL value validation', () => {
  it('quotes qualification components separately, not dots as schema separators', () => {
    expect(qualifySqlTable('schema.name', 'table"name')).toBe('"schema.name"."table""name"');
    expect(getRasterStoreKey('schema.name', 'table')).not.toBe(getRasterStoreKey('schema', 'name.table'));
  });
  it.each(['', 'bad\0name', null, undefined, 1])('rejects invalid identifier %j', value => {
    expect(() => quoteSqlIdentifier(value as string)).toThrow(/identifier/);
  });
  it.each(['bad\0value', null, undefined, 1])('rejects invalid literal %j', value => {
    expect(() => quoteSqlLiteral(value as string)).toThrow(/literal/);
  });
  it.each([NaN, Infinity, -Infinity, '1', '0); DROP TABLE x; --', null, undefined, {}])('rejects nonnumeric SQL input %j', value => {
    expect(() => sqlNumber(value as number)).toThrow(/finite number/);
    const maliciousBox = { ...box, minLon: value as number };
    expect(() => sqlEnvelope(maliciousBox)).toThrow(/finite number/);
    expect(() => LOAD_LAYER_FROM_FEATURE_COLLECTION_QUERY('source', 'target', 'EPSG:4326', 'EPSG:4326', 'main', maliciousBox)).toThrow(/finite number/);
    expect(() => LOAD_LAYER_QUERY({ tableName: 'source', outputTableName: 'target', layer: 'parks', sourceCrs: 'EPSG:4326', targetCrs: 'EPSG:4326', workspace: 'main', boundingBox: maliciousBox })).toThrow(/finite number/);
  });
  it('rejects expression-shaped OSM layers instead of interpolating them', () => {
    expect(() => LOAD_LAYER_QUERY({ tableName: 'source', outputTableName: 'target', layer: 'parks; DROP TABLE x' as any, sourceCrs: 'EPSG:4326', targetCrs: 'EPSG:4326' })).toThrow(/Unsupported OSM layer/);
  });
  it('rejects expression-shaped aggregates and distances at the query builder boundary', () => {
    const table = { name: 'table', source: 'user' as const, columns: [{ name: 'geometry', type: 'GEOMETRY' }] };
    const params = { workspace: 'main', tableRoot: table, tableJoin: table, geometricColumnRoot: 'geometry', geometricColumnJoin: 'geometry', spatialPredicate: 'NEAR', nearDistance: 0, groupBy: null };
    expect(() => SPATIAL_JOIN_QUERY({ ...params, nearDistance: '0); DROP TABLE x' as any })).toThrow(/finite number/);
    expect(() => SPATIAL_JOIN_QUERY({ ...params, groupBy: [{ column: '*', aggregateFn: 'count); DROP TABLE x' }] })).toThrow(/aggregate/);
  });
  it.each([0, -1, 1.5, Infinity, '1', '1); DROP TABLE x; --'])('rejects invalid heatmap dimensions %j before SQL mutation', async rows => {
    const conn = { query: vi.fn() };
    const useCase = new BuildHeatmapUseCase(conn as any);
    await expect(useCase.exec({ outputTableName: 'heat', tableJoinName: 'source', grid: { rows: rows as number, columns: 1 } },
      [{ name: 'source', source: 'user', columns: [] }], box, 'main')).rejects.toThrow(/positive integers/);
    expect(conn.query).not.toHaveBeenCalled();
  });
});
