import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { Opening } from '@urban-toolkit/autk-ui';
import { AutkDb, filterSql } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../shared/duckdb';
import type { Footprint, ParcelLink } from './parcel-history';
import {
  plotFilterPredicate,
  isLotFilterAttribute,
  isNumericAttribute,
  type PlotFilters,
  type LotFilterAttribute,
  type LotFrequency,
  type NumericAttribute,
} from './lot-filter-model';

export const metrics = {
  assessland: { label: 'Assessed land value', unit: 'US dollars', symbol: '$' },
  assesstot: { label: 'Total assessed value', unit: 'US dollars', symbol: '$' },
  lotarea: { label: 'Lot area', unit: 'Square feet' },
  officearea: { label: 'Office floor area', unit: 'Square feet' },
  resarea: { label: 'Residential floor area', unit: 'Square feet' },
  numbldgs: { label: 'Buildings', unit: 'Building count' },
  lots: { label: 'Lots', unit: 'Tax lot count' },
} as const;

export type Metric = keyof typeof metrics;
export type Summary = Record<Metric, number | null> & { year: number };
export type BlockSummary = Summary & { block: number };
export type RegionSummary = Summary & { region: string };
export type Lot = Summary & {
  bbl: string;
  geometry_id: string | null;
};

export interface Manifest {
  schema: 2;
  boroughs: { id: string; name: string }[];
  boundaries: string;
  releaseDetails: { year: number; edition: string }[];
  regions: { id: string; name: string; borough: string; detail: boolean }[];
  history: RegionSummary[];
}

type BrooklynManifest = Omit<Manifest, 'schema' | 'boroughs' | 'regions'> & {
  schema: 1;
  borough: string;
  regions: Omit<Manifest['regions'][number], 'borough'>[];
};

export const regionId = /^(?:(?:MN|BX|BK|QN|SI)(?:\d{2}|-unassigned)|unassigned)$/;
export const lotId = /^[1-5]\d{9}$/;

type Polygons<T> = FeatureCollection<Polygon | MultiPolygon, T>;
export type Neighborhoods = Polygons<{ id: string }>;
export type Blocks = Polygons<{ block: number }>;
export type LotShapes = Polygons<{ id: string; block: number }>;
export type BlockIndex = { history: BlockSummary[]; shapes: Record<string, string> };
export type LotScope =
  | { kind: 'borough'; regions: readonly string[] }
  | { kind: 'neighborhood'; region: string }
  | { kind: 'block'; region: string; block: number };

const base = new URL(import.meta.env.BASE_URL, location.href);
const dataRoot = new URL(import.meta.env.VITE_URBAN_CHRONICLES_DATA_URL ?? 'data/urban-chronicles/', base);
if (!dataRoot.pathname.endsWith('/')) dataRoot.pathname += '/';

export const database = new Opening<AutkDb>((db) => void db.destroy());

export async function json<T>(path: string, signal?: AbortSignal): Promise<T> {
  const url = new URL(path, dataRoot);
  const response = await fetch(url, { signal }).catch((error: unknown) => {
    if (signal?.aborted) throw error;
    throw Object.assign(new Error(`Could not fetch MapPLUTO data at ${url.href}.`), { cause: error });
  });
  if (!response.ok) throw new Error(`MapPLUTO data request for ${path} failed (HTTP ${response.status}).`);
  // HTTP content encoding is decoded by fetch. Static hosts can also serve the raw gzip file.
  const encodings = response.headers.get('Content-Encoding')?.toLowerCase().split(',').map((value) => value.trim());
  if (!path.endsWith('.gz') || encodings?.includes('gzip')) return response.json();
  if (!response.body) throw new Error('MapPLUTO data response was empty.');
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json();
}

export async function loadManifest(): Promise<Manifest> {
  const manifest = await json<Manifest | BrooklynManifest>('manifest.json');
  const years = manifest.releaseDetails?.map((release) => release.year);
  if (
    (manifest.schema !== 2 && manifest.schema !== 1) ||
    !years?.length ||
    years.some((year, index) => !Number.isSafeInteger(year) || (index > 0 && year <= years[index - 1]))
  ) {
    throw new Error('This Urban Chronicles dataset has an unsupported manifest.');
  }
  if (manifest.schema === 1) {
    return {
      ...manifest,
      schema: 2,
      boroughs: [{ id: 'BK', name: manifest.borough }],
      regions: manifest.regions.map((region) => ({ ...region, borough: 'BK' })),
    };
  }
  return manifest;
}

export function queryLotFrequency(scope: LotScope, year: number, attribute: LotFilterAttribute, signal: AbortSignal) {
  if (!isLotFilterAttribute(attribute)) throw new Error('Unknown lot histogram attribute.');
  const where = [...scopePredicates(scope, year), `${attribute} IS NOT NULL`];
  return query<LotFrequency>(
    scope,
    (relation) => `SELECT ${attribute} AS value, count(*)::INTEGER AS count
      FROM ${relation} WHERE ${where.join(' AND ')} GROUP BY ${attribute} ORDER BY ${attribute}`,
    signal,
  );
}

export function queryLotScatter(
  scope: LotScope,
  year: number,
  x: NumericAttribute,
  y: NumericAttribute,
  signal: AbortSignal,
) {
  if (!isNumericAttribute(x) || !isNumericAttribute(y)) throw new Error('Scatter plot axes must be numeric.');
  const where = [...scopePredicates(scope, year), `${x} IS NOT NULL`, `${y} IS NOT NULL`];
  return query<{
    x: number;
    y: number;
    xmin: number;
    xmax: number;
    xLow: number | null;
    xHigh: number | null;
    ymin: number;
    ymax: number;
    yLow: number | null;
    yHigh: number | null;
  }>(
    scope,
    (relation) => `SELECT ${x} AS x, ${y} AS y,
      min(${x}) OVER () AS xmin, max(${x}) OVER () AS xmax,
      quantile_cont(${x}, 0.10) FILTER (WHERE ${x} > 0) OVER () AS "xLow",
      quantile_cont(${x}, 0.98) FILTER (WHERE ${x} > 0) OVER () AS "xHigh",
      min(${y}) OVER () AS ymin, max(${y}) OVER () AS ymax,
      quantile_cont(${y}, 0.10) FILTER (WHERE ${y} > 0) OVER () AS "yLow",
      quantile_cont(${y}, 0.98) FILTER (WHERE ${y} > 0) OVER () AS "yHigh"
      FROM ${relation} WHERE ${where.join(' AND ')}
      ORDER BY hash(bbl), bbl LIMIT 4000`,
    signal,
  );
}

export function initializeDatabase() {
  return database.open(
    async () => {
      const db = new AutkDb();
      try {
        await initializeUseCaseDb(db);
        return db;
      } catch (error) {
        await db.destroy();
        throw error;
      }
    },
    () => {},
  );
}

async function query<T>(scope: LotScope, sql: (relation: string) => string, signal: AbortSignal) {
  const regions = scope.kind === 'borough' ? scope.regions : [scope.region];
  // Use only the listed neighborhood partitions and one known data filename.
  if (!regions.length) return [];
  const files = regions.map((region) => {
    if (!regionId.test(region)) throw new Error('Unknown MapPLUTO neighborhood.');
    return `'${new URL(`${region}/lots.parquet`, dataRoot).href.replace(/'/g, "''")}'`;
  });
  const relation =
    scope.kind === 'borough' ? `read_parquet([${files.join(', ')}], filename=true)` : `read_parquet(${files[0]})`;
  const db = await initializeDatabase();
  signal.throwIfAborted();
  if (!db) throw new Error('The browser database could not start.');
  const rows = await db.rawQuery<T[]>({ query: sql(relation), output: { type: 'RETURN_OBJECT' } });
  signal.throwIfAborted();
  return rows as T[];
}

export function plotFilterSql(filters: PlotFilters) {
  const predicate = plotFilterPredicate(filters);
  if (!predicate) return null;
  // Validated editor fields have the same names in the Parquet files.
  const columns = Object.fromEntries(Object.keys(predicate.fields).map(name => [name, name]));
  return filterSql(predicate, columns);
}

export function queryMatchingLocations(
  scope: LotScope,
  level: 'neighborhood' | 'block' | 'lot',
  year: number,
  filters: PlotFilters,
  signal: AbortSignal,
) {
  const where = scopePredicates(scope, year);
  const predicate = plotFilterSql(filters);
  if (predicate) where.push(predicate);
  const field = {
    neighborhood: "regexp_extract(filename, '/([^/]+)/lots[.]parquet$', 1)",
    block: 'block::VARCHAR',
    lot: 'bbl::VARCHAR',
  }[level];
  return query<{ id: string }>(
    scope,
    (relation) => `SELECT DISTINCT ${field} AS id FROM ${relation} WHERE ${where.join(' AND ')}`,
    signal,
  );
}

export function queryLotGeometryIds(
  regions: readonly string[],
  year: number,
  filters: PlotFilters,
  signal: AbortSignal,
) {
  const scope = { kind: 'borough' as const, regions };
  const where = [...scopePredicates(scope, year), 'geometry_id IS NOT NULL'];
  const predicate = plotFilterSql(filters);
  if (predicate) where.push(predicate);
  return query<{ region: string; block: number; id: string }>(
    scope,
    (relation) => `SELECT DISTINCT regexp_extract(filename, '/([^/]+)/lots[.]parquet$', 1) AS region,
      block, geometry_id AS id FROM ${relation} WHERE ${where.join(' AND ')}`,
    signal,
  );
}

export async function loadLotShapes(region: string, shards: readonly (string | undefined)[], signal: AbortSignal) {
  const parts = await Promise.all(
    [...new Set(shards.filter(Boolean))].map((shard) => json<LotShapes>(`${region}/${shard}`, signal)),
  );
  return parts.flatMap(({ features }) => features);
}

function scopePredicates(scope: LotScope, year: number) {
  if (!Number.isSafeInteger(year)) throw new Error('Invalid map year.');
  const where = [`year = ${year}`];
  if (scope.kind === 'block') where.push(blockPredicate(scope.block));
  return where;
}

function blockPredicate(block: number) {
  if (!Number.isSafeInteger(block) || block < 0 || block > 99999) throw new Error('Unknown tax block.');
  return `block = ${block}`;
}

export function queryLots(region: string, block: number, signal: AbortSignal) {
  const where = blockPredicate(block);
  const columns = Object.keys(metrics).filter((metric) => metric !== 'lots');
  return query<Lot>(
    { kind: 'block', region, block },
    (relation) => `SELECT bbl::VARCHAR AS bbl, year, geometry_id, 1 AS lots, ${columns.join(', ')}
    FROM ${relation} WHERE ${where} ORDER BY bbl, year`,
    signal,
  );
}

export async function queryParcelLinks(
  footprints: readonly Footprint[],
  years: readonly number[],
  signal: AbortSignal,
) {
  const db = await initializeDatabase();
  signal.throwIfAborted();
  if (!db || !footprints.length || years.length < 2) return [];
  const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;
  const versions = new Map(footprints.map(({ shape }) => [shape.properties.id, shape.geometry]));
  const geometries = [...versions].map(([id, geometry]) => `(${literal(id)}, ${literal(JSON.stringify(geometry))})`);
  const observations = footprints.map(
    ({ key, year, shape }) => `(${literal(key)}, ${years.indexOf(year)}, ${literal(shape.properties.id)})`,
  );
  const rows = await db.rawQuery<ParcelLink[]>({
    query: `WITH geometries AS (
      SELECT id, ST_MakeValid(ST_GeomFromGeoJSON(geojson)) AS geom
      FROM (VALUES ${geometries.join(',')}) AS input(id, geojson)
    ), observations AS (
      SELECT * FROM (VALUES ${observations.join(',')}) AS input(obs, step, id) WHERE step >= 0
    ), candidates AS (
      SELECT DISTINCT a.id AS old_id, b.id AS new_id
      FROM geometries a JOIN geometries b ON a.id <> b.id AND ST_Intersects_Extent(a.geom, b.geom)
      JOIN observations earlier ON earlier.id = a.id
      JOIN observations later ON later.id = b.id AND later.step = earlier.step + 1
    ), intersections AS (
      SELECT old_id, new_id, ST_Area(ST_Intersection(a.geom, b.geom)) AS overlap,
        LEAST(ST_Area(a.geom), ST_Area(b.geom)) AS smaller
      FROM candidates JOIN geometries a ON old_id = a.id JOIN geometries b ON new_id = b.id
    ), matching_versions AS (
      SELECT old_id, new_id, overlap FROM intersections WHERE overlap > 0 AND overlap >= 0.25 * smaller
      UNION ALL
      SELECT id, id, ST_Area(geom) FROM geometries
    )
    SELECT a.obs AS "from", b.obs AS "to", overlap
    FROM matching_versions JOIN observations a ON a.id = old_id
    JOIN observations b ON b.id = new_id AND b.step = a.step + 1`,
    output: { type: 'RETURN_OBJECT' },
  });
  signal.throwIfAborted();
  return rows as ParcelLink[];
}
