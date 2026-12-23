import { expect, it, vi } from 'vitest';
import type { FeatureCollection, Geometry } from 'geojson';
import { prepare } from '../../../fixtures/prepare-vector';

it('maps building tags in meters into a workspace in US survey feet', () => {
  const source: FeatureCollection = { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: { height: 30 },
    geometry: { type: 'Polygon', coordinates: [[[0, 0], [100, 0], [0, 100], [0, 0]]] },
  }] };
  const crs = '+proj=utm +zone=18 +datum=WGS84 +units=us-ft +no_defs';
  const { data } = prepare(source, 'buildings', undefined, crs);
  expect(Math.max(...data.geometry[0].position.filter((_, i) => i % 3 === 2))).toBeCloseTo(30 * 3937 / 1200);
  expect(source.features[0].properties?.height).toBe(30);
});

it('rejects empty collections and invalid nested geometry before rendering', () => {
  const empty: FeatureCollection = { type: 'FeatureCollection', features: [] };
  expect(() => prepare(empty)).toThrow(/empty/);
  for (const geometry of [null, { type: 'GeometryCollection' as const, geometries: [] }]) {
    expect(() => prepare({ ...empty, features: [{ type: 'Feature', properties: {}, geometry }] })).toThrow(/empty/);
  }
  const invalid = { type: 'GeometryCollection', geometries: [{ type: 'Bogus' }] };
  expect(() => prepare({ ...empty, features: [{ type: 'Feature', properties: {}, geometry: invalid as unknown as Geometry }] }, 'roads'))
    .toThrow(/Invalid GeoJSON geometry/);
});

it('retains the input ID for inferred lines after nulls and explicit roads after points', () => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    for (const type of [undefined, 'roads'] as const) {
      const result = prepare({ type: 'FeatureCollection', features: [
        { type: 'Feature', ...{ autkId: 0 }, properties: {}, geometry: type ? { type: 'Point', coordinates: [0, 0] } : null },
        { type: 'Feature', ...{ autkId: 92 }, properties: {}, geometry: { type: 'GeometryCollection', geometries: [
          { type: 'LineString', coordinates: [[0, 0], [20, 0]] },
        ] } },
      ] }, type);
      expect(result.type).toBe(type ?? 'polylines');
      expect(result.data.components.map(c => c.autkId)).toEqual([92]);
    }
    expect(warning).toHaveBeenCalledWith(expect.stringMatching(/autkId 0.*Point/));
  } finally {
    warning.mockRestore();
  }
});
