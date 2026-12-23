import type { AutkId, BoundingBox, IdentifiedCollection, LayerType } from '@urban-toolkit/autk-core';
import type { FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';

/** Paths to a single DuckDB-Wasm browser bundle (module and worker). */
export interface DuckDbBundle {
  mainModule: string;
  mainWorker: string;
  pthreadWorker?: string | null;
}

/** Custom DuckDB-Wasm browser bundle set accepted by {@link AutkDbInitOptions.duckdbBundles}. */
export interface DuckDbBundles {
  mvp: DuckDbBundle;
  eh?: DuckDbBundle;
  coi?: DuckDbBundle & { pthreadWorker: string };
}

/**
 * Optional browser DuckDB-Wasm asset resolution settings for `AutkDb.init()`.
 *
 * Ignored in Node.js, which always loads DuckDB from the installed `@duckdb/duckdb-wasm` package.
 */
export interface AutkDbInitOptions {
  /**
   * Directory URL where self-hosted DuckDB assets (`duckdb-mvp.wasm`, `duckdb-browser-mvp.worker.js`,
   * `duckdb-eh.wasm`, `duckdb-browser-eh.worker.js`) are served.
   */
  assetBaseUrl?: string;
  /**
   * Explicit DuckDB-Wasm bundle map (takes precedence over `assetBaseUrl` and `useCdn`).
   */
  duckdbBundles?: DuckDbBundles;
  /**
   * Explicitly opt in (`true`) or out (`false`) of loading DuckDB-Wasm assets from jsDelivr.
   * Defaults to sibling self-hosted assets on ordinary `http:`/`https:` hosts and only uses
   * jsDelivr automatically when loaded from known module-transform CDNs (such as `esm.sh`).
   */
  useCdn?: boolean;
}

export {
  PARKS_LEISURE_VALUES,
  PARKS_LANDUSE_VALUES,
  PARKS_NATURAL_VALUES,
  WATER_NATURAL_VALUES,
  WATER_FEATURE_VALUES,
  EXCLUDED_ROADS_VALUES,
  EXCLUDED_BUILDING_VALUES,
} from './consts';

/**
 * Supported origins for tables registered in the database workspace.
 *
 * Distinguishes built-in loaders from user-provided tables so callers can branch on import behavior.
 */
export type TableSource = 'osm' | 'geojson' | 'csv' | 'json' | 'geotiff' | 'user';

/**
 * Describes a single table column as reported by DuckDB.
 *
 * Keeps schema metadata small and stable for UI rendering and query planning.
 */
export interface Column {
  /** Stable column name used in queries and result objects. */
  name: string;
  /** Database type string returned for the column. */
  type: string;
}

/**
 * Metadata for one raster band exposed by a GeoTIFF-backed table.
 *
 * Used by raster-aware consumers to present labels and target individual bands.
 */
export interface RasterBandMetadata {
  /** Internal band identifier used by raster operations. */
  id: string;
  /** Human-readable label shown in UI controls and outputs. */
  label: string;
  /** When present, each integer cell value indexes this ordered list of class names. */
  categories?: string[];
}

/**
 * Shared metadata stored for every table tracked by the workspace.
 *
 * Provides the common contract used by all table variants regardless of source or geometry support.
 */
export interface BaseTable {
  /** Declares how the table entered the database. */
  source: TableSource;
  /** Unique table name within the active workspace. */
  name: string;
  /** Flat schema information returned by DuckDB. */
  columns: Column[];
  /** Cached layer extent when the table contains geometry data. */
  boundingBox?: BoundingBox;
  /** Optional raster band metadata when the table stores raster data. */
  bands?: RasterBandMetadata[];
}

/**
 * Raw OSM import that has not yet been materialized as a renderable layer.
 *
 * Represents the unclassified OSM staging table created before layer extraction.
 */
export interface OsmTable extends BaseTable {
  /** Marks the table as originating from the OSM loader. */
  source: 'osm';
  /** Stays undefined until the raw import is converted into a layer table. */
  type?: undefined;
}

/**
 * OSM-derived layer with an explicit geometry type for rendering and queries.
 *
 * Used after OSM data has been classified into a concrete map layer.
 */
export interface OsmLayerTable extends BaseTable {
  /** Marks the table as originating from the OSM loader. */
  source: 'osm';
  /** Geometry category used for rendering, styling, and spatial operations. */
  type: LayerType;
}

/**
 * GeoJSON imports retain spatial data even when no single render family applies.
 */
export interface GeojsonTable extends BaseTable {
  /** Marks the table as originating from the GeoJSON loader. */
  source: 'geojson';
  /** Caller-supplied roles survive replacement and partial updates. */
  explicitLayerType?: boolean;
  /** Explicit or inferred render family. Mixed collections have no inferred type. */
  type?: LayerType;
}

/**
 * CSV table that may remain tabular or expose renderable geometry.
 *
 * Represents comma-separated data and can become a point, polyline, or polygon layer when geometry columns are configured during loading.
 */
export interface CsvTable extends BaseTable {
  /** Marks the table as originating from the CSV loader. */
  source: 'csv';
  /** Optional renderable layer type when geometry columns were materialized during CSV loading. */
  type?: Exclude<LayerType, 'raster'>;
}

/**
 * JSON table that may remain tabular or expose renderable geometry.
 *
 * Represents generic JSON records and can become a point, polyline, or polygon layer when geometry columns are configured during loading.
 */
export interface JsonTable extends BaseTable {
  /** Marks the table as originating from the JSON loader. */
  source: 'json';
  /** Optional renderable layer type when geometry columns were materialized during JSON loading. */
  type?: Exclude<LayerType, 'raster'>;
}

/**
 * GeoTIFF-backed raster table.
 *
 * Identifies tables whose data should be treated as raster imagery rather than vector geometry.
 */
export interface GeotiffTable extends BaseTable {
  /** Marks the table as originating from the GeoTIFF loader. */
  source: 'geotiff';
  /** Fixed raster layer kind used by raster-specific rendering paths. */
  type: 'raster';
}

/**
 * User-provided table that may be plain tabular data or an explicit layer.
 *
 * Supports custom tables that can optionally declare their own renderable layer type.
 */
export interface UserTable extends BaseTable {
  /** Marks the table as supplied directly by user code. */
  source: 'user';
  /** Optional layer kind when the user table should participate in rendering. */
  type?: LayerType;
}

/**
 * All table metadata variants that can be stored in an `AutkDb` workspace.
 *
 * Serves as the main discriminated union for branching on table source and renderability.
 */
export type Table = OsmTable | OsmLayerTable | CsvTable | JsonTable | GeojsonTable | GeotiffTable | UserTable;

/** Mixed GeoJSON remains exportable without a default render type. */
export type ExportableTable = GeojsonTable | (Table & { type: LayerType });

/** Paired target CRS and coordinate precision for a workspace's vector geometries. */
export interface WorkspaceConfiguration {
  /** Target coordinate reference system used for stored geometries. */
  crs: string;
  /** Coordinate grid in workspace CRS units for stored vectors and spatial operation results. */
  precisionGrid: number;
}

/** Workspace-local registry, spatial configuration and cached extents for one schema. */
export interface WorkspaceData extends WorkspaceConfiguration {
  /** Table metadata currently registered for the workspace schema. */
  tables: Array<Table>;
  /** Cached immutable default bounding box for the workspace. */
  workspaceBoundingBox?: BoundingBox;
  /** Cached immutable default crop layer for the workspace, or `null` when none exists. */
  workspaceCropLayer?: string | null;
  /** OSM masks retained for spatial constraints but omitted from public layer listings. */
  internalLayerNames?: string[];
}

/**
 * Narrows a table to metadata that can be rendered on a map.
 *
 * Use this guard before accessing `table.type` in visualization code.
 *
 * @param table - Table metadata to inspect.
 * @returns `true` when the table has a defined renderable `type`.
 * @throws Never throws.
 * @example
 * const renderable = tables.filter(isRenderableTable);
 * console.log(renderable[0]?.type); // 'point', 'polygon', 'line', or 'raster'
 */
export function isRenderableTable(table: Table): table is Table & { type: LayerType } {
  return table.type !== undefined;
}

/**
 * Narrows a table to vector geometry layers.
 *
 * Excludes raw OSM tables, plain tabular imports, and raster tables.
 *
 * @param table - Table metadata to inspect.
 * @returns `true` for vector tables, including mixed GeoJSON with no default render type.
 * @throws Never throws.
 * @example
 * const vectorTables = tables.filter(isVectorTable);
 * console.log(vectorTables.every((table) => table.type !== 'raster')); // true
 */
export function isVectorTable(
  table: Table,
): table is OsmLayerTable | GeojsonTable | (CsvTable & { type: Exclude<LayerType, 'raster'> }) | (UserTable & { type: Exclude<LayerType, 'raster'> }) {
  return table.type !== 'raster' && (table.source === 'geojson' || table.type !== undefined);
}

/**
 * Narrows a table to raster-backed layers.
 *
 * Use this guard before reading raster band metadata or raster-specific options.
 *
 * @param table - Table metadata to inspect.
 * @returns `true` when the table represents raster data.
 * @throws Never throws.
 * @example
 * const rasterTables = tables.filter(isRasterTable);
 * console.log(rasterTables[0]?.bands?.map((band) => band.label)); // ['Band 1']
 */
export function isRasterTable(
  table: Table,
): table is GeotiffTable | (UserTable & { type: 'raster' }) {
  return table.type === 'raster';
}

/** A raster payload has no vector feature identity. */
type RasterCollection = Omit<FeatureCollection<null>, 'features'> & {
  features: (FeatureCollection<null>['features'][number] & { autkId?: never })[];
};

/** Vector rows carry validated IDs. Compact rasters carry band data instead. */
export type LayerCollection = VectorCollection<Geometry | null> | RasterCollection;

type VectorCollection<G extends Geometry | null> = Omit<IdentifiedCollection<FeatureCollection<G>>, 'features'> & {
  features: Array<FeatureCollection<G>['features'][number] & {
    autkId: AutkId;
    /** Immediate contributors to entities created by deriveLayer. */
    sourceAutkIds?: readonly AutkId[];
  }>;
};

/**
 * Narrows a `getLayer()` result to a vector FeatureCollection with non-null geometries.
 *
 * Compact raster layers return `geometry: null` and evaluate to `false`.
 */
export function isVectorFeatureCollection(
  collection: LayerCollection,
): collection is VectorCollection<Geometry>;
export function isVectorFeatureCollection(
  collection: FeatureCollection<Geometry | null, GeoJsonProperties>,
): collection is FeatureCollection<Geometry, GeoJsonProperties>;
export function isVectorFeatureCollection(
  collection: FeatureCollection<Geometry | null, GeoJsonProperties>,
): collection is FeatureCollection<Geometry, GeoJsonProperties> {
  return collection.features.every((feature) => feature.geometry !== null);
}
