# DB public API

[Report and counting rules](../10-PUBLIC-API.md) · [Entry point](../../../autk-db/src/index.ts) · [Package manifest](../../../autk-db/package.json)

`@urban-toolkit/autk-db` at `cc8304f7` exposes 20 runtime names and 56 type-only names.

The separate Vite plugin and client declaration are covered in the [DB overview](../10-PUBLIC-API.md#db).

## Classes

| Class | Declared methods | Source |
| --- | ---: | --- |
| [`AutkDb`](#autkdb) | 24 | [`db.ts`](../../../autk-db/src/db.ts) |

### AutkDb

```typescript
class AutkDb {
    getTablesMetadata(): Array<Table>;
    init(options?: AutkDbInitOptions): Promise<void>;
    destroy(): Promise<void>;
    setWorkspace(name: string, configuration?: WorkspaceConfiguration): Promise<void>;
    getWorkspaces(): string[];
    getCurrentWorkspace(): string;
    getWorkspaceConfiguration(): WorkspaceConfiguration;
    loadOsm(params: LoadOsmParams): Promise<OsmLoadTimings>;
    loadCsv(params: LoadCsvParams): Promise<CsvTable>;
    loadJson(params: LoadJsonParams): Promise<JsonTable>;
    loadGeojson(params: LoadGeojsonParams): Promise<GeojsonTable>;
    loadGeoTiff(params: LoadGeoTiffParams): Promise<GeotiffTable>;
    getRaster(tableName: string): Promise<FeatureCollection<null>>;
    getLayer(layerTableName: string, options?: GetLayerOptions): Promise<FeatureCollection<Geometry | null>>;
    getBoundingBoxFromLayer(layerName: string): Promise<BoundingBox>;
    getLayersMetadata(): Array<Table & {
        type: Exclude<LayerType, "raster">;
    }>;
    getRastersMetadata(): Array<Table & {
        type: "raster";
    }>;
    getTable(tableName: string): Promise<GetTableOutput>;
    patchProperties({ tableName, changes }: {
        tableName: string;
        changes: readonly PropertyEdit[];
    }): Promise<{
        matched: number;
        changed: number;
    }>;
    updateTable(params: Omit<UpdateTableParams, "workspace">): Promise<Table>;
    spatialQuery(params: SpatialQueryParams): Promise<Table>;
    rawQuery<T = RawQueryOutput>(params: RawQueryParams): Promise<T | Table>;
    removeLayer(tableName: string): Promise<void>;
    buildHeatmap(params: BuildHeatmapParams): Promise<Table>;
}
```

## Functions

[`interfaces.ts`](../../../autk-db/src/interfaces.ts)

```typescript
function isRasterTable(table: Table): table is GeotiffTable | (UserTable & {
    type: 'raster';
});
function isRenderableTable(table: Table): table is Table & {
    type: LayerType;
};
function isVectorFeatureCollection(collection: FeatureCollection<Geometry | null, GeoJsonProperties>): collection is FeatureCollection<Geometry, GeoJsonProperties>;
function isVectorTable(table: Table): table is OsmLayerTable | GeojsonTable | (CsvTable & {
    type: Exclude<LayerType, 'raster'>;
}) | (UserTable & {
    type: Exclude<LayerType, 'raster'>;
});
```

[`predicate-sql.ts`](../../../autk-db/src/predicate-sql.ts)

```typescript
function filterSql(filter: ParsedFilter, columns: Readonly<Record<string, string>>, options?: {
    idColumn?: string;
}): string;
```

[`selection-sql.ts`](../../../autk-db/src/selection-sql.ts)

```typescript
function regionPredicate(ring: Ring, target: [
    lon: string,
    lat: string
] | string, crs?: string): string;
function selectionSql(selection: NamedSelection, layout: TableLayout, options: SelectionSqlOptions): string;
```

[`use-cases/load-osm-overpass/interfaces.ts`](../../../autk-db/src/use-cases/load-osm-overpass/interfaces.ts)

```typescript
function isBoundingBoxArea(area: OsmQueryArea): area is OsmBoundingBoxArea;
```

## Enums and constants

[`defaults.ts`](../../../autk-core/src/defaults.ts)

```typescript
const DEFAULT_WORKSPACE_CRS = "EPSG:3395";
```

[`consts.ts`](../../../autk-db/src/consts.ts)

```typescript
const DEFAULT_SOURCE_CRS = "EPSG:4326";
const DEFAULT_WORKSPACE_NAME = "autk";
const DEFAULT_WORKSPACE_PRECISION_GRID = 0.01;
const EXCLUDED_BUILDING_VALUES: readonly [
    "shed",
    "garage",
    "garages",
    "carport",
    "hut",
    "kiosk",
    "toilets",
    "service",
    "transformer_tower",
    "sty",
    "container"
];
const EXCLUDED_ROADS_VALUES: readonly [
    "cycleway",
    "elevator",
    "footway",
    "steps",
    "pedestrian",
    "proposed",
    "construction",
    "abandoned",
    "platform",
    "raceway"
];
const PARKS_LANDUSE_VALUES: readonly [
    "wood",
    "grass",
    "forest",
    "orchard",
    "village_green",
    "vineyard",
    "cemetery",
    "meadow"
];
const PARKS_LEISURE_VALUES: readonly [
    "dog_park",
    "park",
    "playground",
    "recreation_ground"
];
const PARKS_NATURAL_VALUES: readonly [
    "wood",
    "grass",
    "grassland",
    "forest",
    "scrub",
    "heath",
    "meadow"
];
const WATER_FEATURE_VALUES: readonly [
    "pond",
    "reservoir",
    "lagoon",
    "stream_pool",
    "lake",
    "pool",
    "canal",
    "river"
];
const WATER_NATURAL_VALUES: readonly [
    "water",
    "wetland",
    "strait",
    "spring"
];
```

## Type-only exports

Each link opens the source that defines the listed types.

| Source | Names |
| --- | --- |
| [`interfaces.ts`](../../../autk-db/src/interfaces.ts) | `AutkDbInitOptions`, `BaseTable`, `Column`, `CsvTable`, `DuckDbBundle`, `DuckDbBundles`, `GeojsonTable`, `GeotiffTable`, `JsonTable`, `OsmLayerTable`, `OsmTable`, `RasterBandMetadata`, `Table`, `TableSource`, `UserTable`, `WorkspaceConfiguration` |
| [`selection-sql.ts`](../../../autk-db/src/selection-sql.ts) | `PlaceColumns`, `SelectionSqlOptions`, `TableLayout` |
| [`use-cases/build-heatmap/interfaces.ts`](../../../autk-db/src/use-cases/build-heatmap/interfaces.ts) | `BuildHeatmapParams`, `HeatmapAggregateFunction`, `HeatmapGroupBy` |
| [`use-cases/get-layer/interfaces.ts`](../../../autk-db/src/use-cases/get-layer/interfaces.ts) | `GetLayerOptions` |
| [`use-cases/get-table/interfaces.ts`](../../../autk-db/src/use-cases/get-table/interfaces.ts) | `GetTableOutput` |
| [`use-cases/load-csv/interfaces.ts`](../../../autk-db/src/use-cases/load-csv/interfaces.ts) | `CsvDefaultLatLngGeometryColumns`, `CsvGeometryColumns`, `CsvGeometryLayerType`, `CsvLatLngGeometryColumns`, `CsvWktGeometryColumns`, `LoadCsvParams` |
| [`use-cases/load-geojson/interfaces.ts`](../../../autk-db/src/use-cases/load-geojson/interfaces.ts) | `LoadGeojsonParams` |
| [`use-cases/load-geotiff/interfaces.ts`](../../../autk-db/src/use-cases/load-geotiff/interfaces.ts) | `CategoricalRgbPalette`, `LoadGeoTiffParams` |
| [`use-cases/load-json/interfaces.ts`](../../../autk-db/src/use-cases/load-json/interfaces.ts) | `JsonDefaultLatLngGeometryColumns`, `JsonGeometryColumns`, `JsonGeometryLayerType`, `JsonLatLngGeometryColumns`, `JsonWktGeometryColumns`, `LoadJsonParams` |
| [`use-cases/load-osm-overpass/interfaces.ts`](../../../autk-db/src/use-cases/load-osm-overpass/interfaces.ts) | `LayerLoadTimings`, `LoadingPhase`, `LoadOsmParams`, `OnLoadingProgress`, `OsmBoundingBoxArea`, `OsmLoadTimings`, `OsmNamedArea`, `OsmQueryArea`, `OsmTagFilter`, `OsmTagSet` |
| [`use-cases/raw-query/interfaces.ts`](../../../autk-db/src/use-cases/raw-query/interfaces.ts) | `RawQueryOutput`, `RawQueryParams` |
| [`use-cases/spatial-join/interfaces.ts`](../../../autk-db/src/use-cases/spatial-join/interfaces.ts) | `AggregateFunction`, `NearConfig`, `SpatialQueryParams` |
| [`use-cases/update-table/interfaces.ts`](../../../autk-db/src/use-cases/update-table/interfaces.ts) | `UpdateStrategy`, `UpdateTableParams` |
