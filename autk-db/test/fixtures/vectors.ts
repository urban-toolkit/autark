import type { FeatureCollection, Geometry, LineString, Point } from 'geojson';

export const line: LineString = { type: 'LineString', coordinates: [[0, 0], [0.001, 0.001]] };
export const point: Point = { type: 'Point', coordinates: [0, 0] };
export function collection(...geometries: (Geometry | null)[]): FeatureCollection<Geometry | null> {
  return { type: 'FeatureCollection', features: geometries.map((geometry, id) => ({
    type: 'Feature', properties: {}, id, geometry,
  })) };
}
