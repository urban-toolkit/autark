import { describe, expect, it, vi } from 'vitest';
import { SpatialJoinUseCase } from '../../../../src/use-cases/spatial-join/use-case';
import { parseIdColumn } from '../../../../src/use-cases/update-table/interfaces';
import { LoadOsmFromOverpassApiUseCase } from '../../../../src/use-cases/load-osm-overpass/use-case';

describe('SQL and Overpass expression safety', () => {
  it('quotes update ID column names instead of interpreting them as SQL', () => {
    expect(parseIdColumn('select').sqlExpression).toBe('"select"');
    expect(parseIdColumn('id"; DROP TABLE x; --').sqlExpression).toBe('"id""; DROP TABLE x; --"');
    expect(() => parseIdColumn('')).toThrow(/identifier/i);
  });

  it.each([NaN, Infinity, -Infinity, -1, '1); DROP TABLE x; --'])('rejects unsafe NEAR distance %s before SQL', async distance => {
    const conn = { query: vi.fn() };
    const usecase = new SpatialJoinUseCase(conn as any);
    await expect(usecase.exec({ tableRootName: 'a', tableJoinName: 'b', near: { distance: distance as number } }, [], 'autk')).rejects.toThrow(/distance/i);
    expect(conn.query).not.toHaveBeenCalled();
  });

  it.each(['sum); DROP TABLE x; --', 'arbitrary', '', 123])('rejects invalid aggregation %s before SQL', async aggregateFn => {
    const conn = { query: vi.fn() };
    const usecase = new SpatialJoinUseCase(conn as any);
    await expect(usecase.exec({ tableRootName: 'a', tableJoinName: 'b', groupBy: [{ column: 'x', aggregateFn: aggregateFn as any }] }, [], 'autk')).rejects.toThrow(/aggregate/i);
    expect(conn.query).not.toHaveBeenCalled();
  });

  it('encodes named areas as string literals in all Overpass query builders', () => {
    const api = new LoadOsmFromOverpassApiUseCase({} as any, {} as any) as any;
    const region = 'region";out;\\slash\n';
    const area = 'area";out;\\slash\n';
    const queryArea = { geocodeArea: region, areas: [area] };
    const queries = [api.buildBoundariesQuery(queryArea), api.buildLayerGroupQuery(queryArea, ['roads']),
      api.buildTagSetQuery(queryArea, [{ name: 'x', type: 'points', tags: [{ key: 'amenity', value: 'school' }] }]),
      ...api.buildBuildingsTileQueries(queryArea, { west: 0, south: 0, east: 1, north: 1 })];
    for (const query of queries) {
      expect(query).toContain(`area["name"=${JSON.stringify(region)}]`);
      expect(query).toContain(`relation["name"=${JSON.stringify(area)}]`);
      expect(query).not.toContain(`"${region}"`);
    }
  });
});
