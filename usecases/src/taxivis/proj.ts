// EPSG:4326 <-> EPSG:3395 (World Mercator, WGS84 ellipsoid): the CRS autk-db gives every layer and autk-map draws in.
// The JavaScript conversion is autk-core's (`lonLatToCrs`); this file keeps only the SQL version of the same projection.
import { lonLatToCrs } from '@urban-toolkit/autk-core';

const R = 6378137;
const E = 0.0818191908426215;   // first eccentricity of WGS84

export const lonLatToMerc = (lon: number, lat: number): [number, number] => lonLatToCrs('EPSG:3395', lon, lat);

/** The same projection as a SQL expression on lon/lat column names, to bin trips on the map plane. */
export const sqlMercX = (lon: string) => `(${R} * radians(${lon}))`;
export const sqlMercY = (lat: string) =>
  `(${R} * (ln(tan(pi() / 4 + radians(${lat}) / 2)) - ${E / 2} * ln((1 + ${E} * sin(radians(${lat}))) / (1 - ${E} * sin(radians(${lat}))))))`;
