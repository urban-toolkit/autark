# Vector loading and layer inference

[Coordination index](../02-COORDINATION.md)

## Implementation

Core's `inferGeometryFamily` scans nested geometry leaves. DB keeps mixed GeoJSON available through `getTablesMetadata()` and `getLayer()`. Its `GeojsonTable.type` is now optional, so consumers should check it before rendering. `getLayersMetadata()` lists only layers with a render type. Map requires an explicit role or separate collections for mixed families. DB preserves null feature geometries. Direct rendering skips them. See the [FeatureCollection contract](FEATURE-COLLECTION-CONTRACT.md).

[Regression tests](../../../autk-db/test/vector-loading.test.ts) compare projected direct input with DB output in workspace coordinates. Pass `sourceCrs` for geographic input to Map and omit it for DB output in the same workspace. Compute expects workspace coordinates for both layers and viewpoints.

Map and ComputeRender share `inferCollectionLayerType`. Omit the type for homogeneous polygons and lines. Pass semantic roles such as `roads`, `buildings`, `water`, `parks` and `surface` explicitly. For mixed data, use a compatible explicit type to select supported geometries or split the collection. Building parts retain their stricter geometry and index checks.

ComputeRender rejects unsupported scene types (including points, raster and tiles) and layers that produce no triangles before requesting a GPU device. This also applies when there are no viewpoint samples. Class aggregation uses the resolved type. Object aggregation retains the source identities of the participating features. ComputeGpgpu continues to process individual rows independently of rendering.

## Original investigation

**Goal.** Passing a DB layer’s reported type to map should reproduce the intended geometry family. Make source coordinates, validation and workspace transformations explicit.

## Reproduced differences

Local checks at `039baff1` used the workspace builds, Node 26.13.1 and DuckDB-Wasm spatial. Each DB round trip ran in a fresh workspace with projected input declared as `EPSG:3395`. Map loading stopped before GPU upload and compute ran its mesh preparation step. The checks measured geometry and metadata, without testing rendered pixels or picking.

| Input | Observed behavior | Consequence |
| --- | --- | --- |
| A `GeometryCollection` containing one line from `[0, 0]` to `[20, 0]` | [DB](../../../autk-db/src/use-cases/load-geojson/use-case.ts#L80) labeled it `polygons`. Passing that type with `getLayer()` to map produced zero fill indices. [Map inference](../../../autk-map/src/map.ts#L2199) on the same returned data chose `polylines` and produced six line indices. | Forwarding the DB type changes the rendering path. |
| Point followed by line | DB stored both rows and labeled the layer `points`. Map with that label emitted only the point. Direct map inference rejected mixed families. | The first row can determine which features reach the renderer. |
| Null geometry before or between valid lines | Map and compute kept the original offsets of valid lines. DB rejected a leading null before SQL. A middle null reached the spatial parser and the caller received a transaction error. | The error depends on row order and can hide the offending feature. |

## Proposed changes

1. **Share collection inference in core.** Inspect all non-null leaves recursively for map and DB. Preserve explicit roles such as roads and buildings. Report mixed or empty families before assigning a render type. Keep mixed spatial data usable in DB without silently choosing the first family for display. Validate null handling before SQL and report the source offset. Review compatibility with existing inferred DB table types.
2. **Make projection assumptions explicit.** [DB](../../../autk-db/src/consts.ts#L13) defaults to longitude/latitude input and projects into the workspace. [Map](../../../autk-map/src/map.ts#L878) assumes workspace coordinates unless given `sourceCrs`. [Compute render](../../../autk-compute/src/compute-render.ts#L122) expects layers and viewpoints in the same coordinates. Compare direct loading with explicit source CRS against DB output loaded without a second projection. Use a common origin and account for [DB precision and clipping](../../../autk-db/src/db.ts#L1197). Coordinate origin only shifts local coordinates.

## Acceptance tests

Run each input directly through map and through `loadGeojson()`, `getLayer()` and map. Compare the inferred family and the participating features with and without the DB type. Reorder the inputs, include all-null and empty collections, and verify failures leave the previous layer intact.

Test longitude/latitude input with an explicit source CRS against the same features returned by DB. Allow for intentional grid rounding and workspace clipping. Pass the resulting workspace coordinates to compute and check [triangulation](TRIANGULATION.md) at the same origin.
