import { DEFAULT_WORKSPACE_CRS, resolveCrsDefinition } from '@urban-toolkit/autk-core';

const R = 6378137;
const E = 0.0818191908426215;   // first eccentricity of WGS84

// Preserve the analytic World Mercator shortcut for large trip tables.
const sqlMercX = (lon: string) => `(${R} * radians(${lon}))`;
const sqlMercY = (lat: string) =>
  `(${R} * (ln(tan(pi() / 4 + radians(${lat}) / 2)) - ${E / 2} * ln((1 + ${E} * sin(radians(${lat}))) / (1 - ${E} * sin(radians(${lat}))))))`;

/** Project both coordinates together for grids whose axes depend on both longitude and latitude. */
export function projectedColumns(lon: string, lat: string, crs = DEFAULT_WORKSPACE_CRS) {
  if (crs === 'EPSG:3395') return [sqlMercX(lon), sqlMercY(lat)];
  const target = resolveCrsDefinition(crs).replace(/'/g, "''");
  const point = `ST_Transform(ST_Point(${lon}, ${lat}), 'EPSG:4326', '${target}', always_xy := true)`;
  return [`ST_X(${point})`, `ST_Y(${point})`];
}
