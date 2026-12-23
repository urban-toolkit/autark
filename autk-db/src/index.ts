/**
 * Public entry point for the `@urban-toolkit/autk-db` package.
 *
 * Re-exports the database class, shared table metadata types, loading parameter types, and OSM-related constants from a single module.
 *
 * @module AutkDb
 * @example
 * import { AutkDb, isVectorTable, DEFAULT_WORKSPACE_NAME } from '@urban-toolkit/autk-db';
 *
 * const db = new AutkDb();
 * console.log(DEFAULT_WORKSPACE_NAME); // 'autk'
 * console.log(isVectorTable({ source: 'geojson', name: 'roads', columns: [], type: 'line' })); // true
 */
export {
  DEFAULT_WORKSPACE_NAME,
  DEFAULT_SOURCE_CRS,
  DEFAULT_WORKSPACE_CRS,
  DEFAULT_WORKSPACE_PRECISION_GRID,
  PARKS_LEISURE_VALUES,
  PARKS_LANDUSE_VALUES,
  PARKS_NATURAL_VALUES,
  WATER_NATURAL_VALUES,
  WATER_FEATURE_VALUES,
  EXCLUDED_ROADS_VALUES,
  EXCLUDED_BUILDING_VALUES,
} from './consts';

export type {
  TableSource,
  Table,
  BaseTable,
  LayerCollection,
  RasterBandMetadata,
  UserTable,
  OsmTable,
  OsmLayerTable,
  GeojsonTable,
  CsvTable,
  JsonTable,
  GeotiffTable,
  Column,
  WorkspaceConfiguration,
  DuckDbBundle,
  DuckDbBundles,
  AutkDbInitOptions,
} from './interfaces';

export {
  isRenderableTable,
  isVectorTable,
  isRasterTable,
  isVectorFeatureCollection,
} from './interfaces';

export type { CategoricalRgbPalette, LoadGeoTiffParams } from './use-cases/load-geotiff/interfaces';
export type { GetTableOutput } from './use-cases/get-table/interfaces';
export type { GetLayerOptions } from './use-cases/get-layer/interfaces';
export type {
  LoadingPhase,
  OnLoadingProgress,
  OsmLoadTimings,
  LayerLoadTimings,
  LoadOsmParams,
  OsmQueryArea,
  OsmNamedArea,
  OsmBoundingBoxArea,
  OsmTagSet,
  OsmTagFilter,
} from './use-cases/load-osm-overpass/interfaces';
export { isBoundingBoxArea } from './use-cases/load-osm-overpass/interfaces';
export type { SpatialQueryParams, AggregateFunction, NearConfig } from './use-cases/spatial-join/interfaces';
export type { BuildHeatmapParams, HeatmapAggregateFunction, HeatmapGroupBy } from './use-cases/build-heatmap/interfaces';
export type {
  CsvDefaultLatLngGeometryColumns,
  CsvLatLngGeometryColumns,
  CsvWktGeometryColumns,
  CsvGeometryColumns,
  CsvGeometryLayerType,
  LoadCsvParams,
} from './use-cases/load-csv/interfaces';
export type { LoadGeojsonParams } from './use-cases/load-geojson/interfaces';
export type {
  JsonDefaultLatLngGeometryColumns,
  JsonLatLngGeometryColumns,
  JsonWktGeometryColumns,
  JsonGeometryColumns,
  JsonGeometryLayerType,
  LoadJsonParams,
} from './use-cases/load-json/interfaces';
export type { DeriveLayerParams } from './use-cases/raw-query/derive-layer';
export type { RawQueryParams, RawQueryOutput } from './use-cases/raw-query/interfaces';
export type { UpdateTableParams, UpdateStrategy } from './use-cases/update-table/interfaces';

export * from './db';

/** The SQL condition for the rows of a table that a `NamedSelection` from autk-core picks. */
export { selectionSql, regionPredicate } from './selection-sql';
export type { PlaceColumns, TableLayout, SelectionSqlOptions } from './selection-sql';
export { filterSql } from './predicate-sql';
