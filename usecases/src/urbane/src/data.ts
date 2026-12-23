import { csvParseRows } from 'd3';
import type { Feature, FeatureCollection, Geometry, LineString, Point, Position } from 'geojson';
import { ensureAutkIds, type IdentifiedCollection, createCoordinateTransform, crsMetresPerUnit, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';
import { METRIC_CRS, type UrbaneLevel } from './config';

// CSV indicators — parse observations, prepare join inputs and attach results to features.

export type CsvTable = { headers: string[]; rows: string[][] };
export type CsvAggregation = 'count' | 'avg' | 'sum';
export type CsvIndicator = {
  id: string;
  label: string;
  weight: number;
  lowerIsBetter: boolean;
  values: Record<UrbaneLevel, Map<string, number | null>>;
};
export type CsvJoinReport = {
  rows: number;
  missingValues: number;
  neighborhoods: { matchedFeatures: number; totalFeatures: number };
  buildings: { matchedFeatures: number; totalFeatures: number };
};

/** CSV records are observations, not keyed neighborhood/building attributes. */
export function parseIndicatorCsv(text: string): CsvTable {
  if (text.length > 10 * 1024 * 1024) throw new Error('CSV files must be at most 10 MB.');
  const records = csvParseRows(text.replace(/^\uFEFF/, '')).filter((row) => row.some((cell) => cell.trim()));
  const headers = records.shift()?.map((header) => header.trim()) ?? [];
  if (
    headers.length < 2 ||
    headers.some((header) => !header) ||
    new Set(headers.map((header) => header.toLowerCase())).size !== headers.length
  ) {
    throw new Error('Provide at least two uniquely named, nonempty CSV columns.');
  }
  if (!records.length || records.length > 100000) throw new Error('Provide between 1 and 100,000 data rows.');
  const bad = records.findIndex((row) => row.length !== headers.length);
  if (bad >= 0) throw new Error(`CSV row ${bad + 2} has a different number of columns than the header.`);
  return { headers, rows: records };
}

/** Validate WGS84 coordinates and use generated row keys, just as the default point datasets do. */
export function prepareCsvPoints(table: CsvTable, aggregation: CsvAggregation, valueColumn = '') {
  if (!['count', 'avg', 'sum'].includes(aggregation)) throw new Error('Choose count, average, or sum.');
  const latitude = table.headers.findIndex((header) => header.toLowerCase() === 'latitude');
  const longitude = table.headers.findIndex((header) => header.toLowerCase() === 'longitude');
  if (latitude < 0 || longitude < 0)
    throw new Error('CSV files need latitude and longitude columns (WGS84), like the default datasets.');
  const valueIndex = table.headers.indexOf(valueColumn);
  if (aggregation !== 'count' && (valueIndex < 0 || valueIndex === latitude || valueIndex === longitude)) {
    throw new Error('Choose a numeric column other than latitude or longitude.');
  }
  let missingValues = 0;
  const rows = table.rows.map((row, index) => {
    const lat = Number(row[latitude]),
      lon = Number(row[longitude]);
    if (
      !row[latitude].trim() ||
      !row[longitude].trim() ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      throw new Error(`CSV row ${index + 2} has invalid latitude/longitude coordinates.`);
    }
    const text = valueIndex < 0 ? '' : row[valueIndex].trim();
    const value = aggregation === 'count' ? 1 : text === '' ? null : Number(text);
    if (value !== null && !Number.isFinite(value))
      throw new Error(`CSV row ${index + 2}: "${text}" is not a finite number.`);
    if (value === null) missingValues++;
    return [lat, lon, index + 1, value];
  });
  return { rows, missingValues };
}

/** Internal identity used to attach cached spatial results; never selected by the CSV caller. */
export function csvFeatureIdentity(feature: Feature<Geometry | null>, level: UrbaneLevel): string {
  const key =
    level === 'neighborhoods'
      ? (feature.properties?.nta2020 ?? feature.properties?.ntaname ?? feature.id)
      : (feature.properties?.building_id ?? feature.id);
  if (key === undefined || key === null) throw new Error('A spatial join target has no stable feature identity.');
  return String(key);
}

/** Apply both-level spatial results, normalizing the current view just like the default datasets. */
export function applyCsvIndicators(
  collection: FeatureCollection,
  indicators: readonly CsvIndicator[],
  level: UrbaneLevel,
): FeatureCollection {
  if (!indicators.length) return collection;
  const targets = ensureAutkIds(collection).features.map(feature => ({
    feature, key: csvFeatureIdentity(feature, level),
  }));
  const columns = indicators.map((indicator) => {
    const values = indicator.values[level];
    let min = Infinity;
    let max = -Infinity;
    for (const { key } of targets) {
      const value = values.get(key);
      if (value == null || !Number.isFinite(value)) continue;
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    return { indicator, values, min, max };
  });
  return {
    ...collection,
    features: targets.map(({ feature, key }) => {
      const csv: Record<string, number | null> = {};
      const csvNormalized: Record<string, number> = {};
      for (const { indicator, values, min, max } of columns) {
        const raw = values.get(key) ?? null;
        csv[indicator.id] = raw;
        const normalized = raw === null || min === max ? 0 : (raw - min) / (max - min);
        csvNormalized[indicator.id] = raw === null ? 0 : indicator.lowerIsBetter ? 1 - normalized : normalized;
      }
      return { ...feature, properties: { ...feature.properties, csv, csvNormalized } };
    }),
  };
}

// Road geometry — split the network and place a sky camera on each segment.

export const ROAD_SEGMENT_METERS = 125;
export const ROAD_SEGMENT_MAX_METERS = 150;
// Manhattan's UTM zone measures ground distances, unlike scale-distorted Mercator map units.
export const roadTransform = (crs: string) => createCoordinateTransform(crs, METRIC_CRS);

// Use the same metric lengths to cut the road and to place the camera along it.
function measurePath(path: Position[], toMeters: ReturnType<typeof roadTransform>) {
  const metric = path.map((point) => toMeters(point));
  const lengths = metric.slice(1).map((point, i) => Math.hypot(point[0] - metric[i][0], point[1] - metric[i][1]));
  return { lengths, length: lengths.reduce((sum, value) => sum + value, 0) };
}

/** Splits OSM linework at existing shared nodes and into balanced, approximately 125 m edges. */
export function segmentRoadNetwork(roads: FeatureCollection, crs = DEFAULT_WORKSPACE_CRS): FeatureCollection<LineString> {
  const toMeters = roadTransform(crs);
  const lines = ensureAutkIds(roads).features.flatMap((feature) => {
    const geometry = feature.geometry;
    const parts =
      geometry.type === 'LineString'
        ? [geometry.coordinates]
        : geometry.type === 'MultiLineString'
          ? geometry.coordinates
          : [];
    return parts
      .map((part, partIndex) => {
        const coordinates = part.filter((point, i) => !i || point[0] !== part[i - 1][0] || point[1] !== part[i - 1][1]);
        if (coordinates.some((point) => !Number.isFinite(point[0]) || !Number.isFinite(point[1])))
          throw new Error('Road coordinates must be finite.');
        return { feature, partIndex, coordinates };
      })
      .filter((line) => line.coordinates.length > 1);
  });
  const occurrences = new Map<string, number>();
  for (const { coordinates } of lines)
    for (const [x, y] of coordinates) {
      const key = `${x},${y}`;
      occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    }
  const features: FeatureCollection<LineString>['features'] = [];
  for (const { feature, partIndex, coordinates } of lines) {
    let start = 0;
    for (let end = 1; end < coordinates.length; end++) {
      const point = coordinates[end];
      if (end < coordinates.length - 1 && occurrences.get(`${point[0]},${point[1]}`) === 1) continue;
      const path = coordinates.slice(start, end + 1);
      start = end;
      const { lengths, length } = measurePath(path, toMeters);
      if (!length) continue;
      const count = Math.max(1, Math.round(length / ROAD_SEGMENT_METERS), Math.ceil(length / ROAD_SEGMENT_MAX_METERS));
      const step = length / count;
      let edge: Position[] = [path[0]];
      let traversed = 0;
      let cut = 1;
      for (let i = 1; i < path.length; i++) {
        while (cut < count && cut * step <= traversed + lengths[i - 1]) {
          const fraction = (cut * step - traversed) / lengths[i - 1];
          const at = path[i - 1].map((value, axis) => value + ((path[i][axis] ?? value) - value) * fraction);
          edge.push(at);
          const id = `road:${feature.autkId}:${partIndex}:${end}:${cut}`;
          features.push({
            type: 'Feature',
            id,
            properties: {
              ...feature.properties,
              roadSegmentId: id,
              roadSourceId: feature.id, sourceAutkId: feature.autkId,
              roadLengthMeters: step,
            },
            geometry: { type: 'LineString', coordinates: edge },
          });
          edge = [at];
          cut++;
        }
        if (edge[edge.length - 1][0] !== path[i][0] || edge[edge.length - 1][1] !== path[i][1]) edge.push(path[i]);
        traversed += lengths[i - 1];
      }
      const id = `road:${feature.autkId}:${partIndex}:${end}:${count}`;
      features.push({
        type: 'Feature',
        id,
        properties: {
          ...feature.properties,
          roadSegmentId: id,
          roadSourceId: feature.id, sourceAutkId: feature.autkId,
          roadLengthMeters: step,
        },
        geometry: { type: 'LineString', coordinates: edge },
      });
    }
  }
  return ensureAutkIds({ type: 'FeatureCollection', features });
}

/** Uses an on-road arc-length midpoint, not a polyline centroid that may lie off the street. */
export function roadViewpoints(roads: FeatureCollection, crs = DEFAULT_WORKSPACE_CRS): IdentifiedCollection<FeatureCollection<Point>> {
  const toMeters = roadTransform(crs);
  const eyeHeight = 1.5 / (crsMetresPerUnit(crs) ?? 1);
  return {
    type: 'FeatureCollection',
    features: ensureAutkIds(roads).features.map((feature) => {
      if (feature.geometry.type !== 'LineString' || feature.geometry.coordinates.length < 2)
        throw new Error('Sky exposure requires segmented road LineStrings.');
      const path = feature.geometry.coordinates;
      const { lengths, length } = measurePath(path, toMeters);
      let remaining = length / 2;
      for (let i = 1; i < path.length; i++) {
        if (remaining <= lengths[i - 1] && lengths[i - 1] > 0) {
          const fraction = remaining / lengths[i - 1];
          const x = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * fraction;
          const y = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * fraction;
          return { ...feature, geometry: { type: 'Point', coordinates: [x, y, eyeHeight] } };
        }
        remaining -= lengths[i - 1];
      }
      throw new Error('Road segments must have a nonzero length.');
    }),
  };
}
