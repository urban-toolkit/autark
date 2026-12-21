# FeatureCollection contract

[Coordination index](README.md) · [Vector loading](VECTOR-LOADING.md) · [Triangulation](TRIANGULATION.md) · [Building heights](BUILDING-HEIGHTS.md)

A missing layer type means the caller has left the role open. A null geometry means the feature has no location. An unknown GeoJSON type is an input error for any operation that reads geometry.

## A1. Classification, semantics and capabilities

[Core](../../../autk-core/src/utils-layer.ts) answers three separate questions.

1. **What is present?** `inferGeometryFamily(collection)` visits all non-null leaves, including nested collections. It returns `points`, `polylines`, `polygons`, `mixed`, or `undefined` when there are no leaves. A MultiPolygon and a Polygon share one family.
2. **What does it mean?** The caller supplies `layerType` to DB or `type` to a renderer. Choose semantic roles explicitly. For example, an untyped polygon with a height property is still a polygon.
3. **Can this renderer draw it?** `resolveRenderLayerType` checks the role against the renderer. Map accepts points, lines and polygons. ComputeRender accepts lines and polygons as scene geometry. Points can still be viewpoints. Tiles and rasters use separate Map workflows.

| Input | DB | Map | ComputeRender | ComputeGpgpu | Plot |
| --- | --- | --- | --- | --- | --- |
| One family, type omitted | Preserve | Render | Render if supported | Process | Process |
| Mixed families, type omitted | Preserve | Reject | Reject | Process | Process |
| Mixed families, explicit compatible role | Preserve | Filter | Filter | Process | Process |
| Some null geometries, otherwise compatible | Preserve | Filter | Filter | Process | Process |
| All null or empty | Preserve | Reject | Reject | Process | Process |
| Unknown GeoJSON geometry type | Reject | Reject | Reject | Reject if geometry is used | Process |
| Invalid explicit layer type | Reject | Reject | Reject | N/A | N/A |
| No renderable geometry | Preserve | Reject | Reject | Process | Process |
| Independent incompatible rows in a building layer | Preserve | Filter | Filter | Process | Process |
| Malformed internal parts in a declared building | Reject | Reject | Reject | Process valid GeoJSON | Process |

**Preserve** keeps source rows and their identities through import, subject to the configured spatial operations. **Process** makes rows available to the selected operation, including filters, transforms and kernels. **Render** draws a supported family. **Filter** skips incompatible rows or parts with diagnostics and rejects the layer if nothing can be drawn. **Reject** stops the operation. Plot and ComputeGpgpu have no layer-type parameter. UI coordinates selections by ID. The umbrella package re-exports these modules.

## A2. DB storage and updates

`loadGeojson` stores a null geometry as SQL NULL. Spatial predicates and clipping leave these rows in place. Empty and all-null tables have no stored bounding box and cannot establish the workspace extent. An existing workspace can still supply the display bounds on export. Coordinates follow the configured projection, precision grid and spatial clipping rules. Clipping a GeoJSON table uses the stored geometry of each row, so an explicit polygon role keeps in-bounds points and lines. Clearing the crop layer removes its mask and keeps the workspace extent. Invalid building topology and precision collapse remain errors.

Use `getTablesMetadata()` and `getLayer(name)` for mixed and unlocated tables. Without an explicit role, their `GeojsonTable.type` is undefined and they do not appear in `getLayersMetadata()`. Replacement and matched updates preserve explicit roles and refresh inferred roles from the resulting table. Export uses the import order where a stored row ID exists. Use `autkId` to link features across sorted or filtered views.

## A3. Geometry compatibility and ownership

| Role | Compatible geometry |
| --- | --- |
| `points` | Point and MultiPoint |
| `polylines`, `roads` | LineString and MultiLineString |
| `polygons`, `surface`, `water`, `parks` | Polygon, MultiPolygon and existing line-based ring inputs |
| `buildings` | Polygonal or ring footprints with valid wall elevations |

Existing polygon builders may close an open path implicitly. This change preserves that behavior. Ordinary collections are visited recursively. A building's GeometryCollection defines indexed components, so nested building collections and incompatible child geometries are errors. An independent point or null row without part metadata is skipped. Duplicate, missing and out-of-range part indices remain errors. A missing or invalid wall height skips the part by default. Windows and walls keep their source feature and original part indices.

## A4. Diagnostics

Renderers aggregate skipped geometry by reason with the layer name, count and first zero-based source index. Counts can refer to individual parts within a multipart feature. Invalid type and empty mesh errors stop the operation before GPU submission. ComputeRender uses the resolved role for class aggregation and original IDs for object aggregation.

## A5. Regression checks

- [Core contract](../../../autk-core/test/feature-collection-contract.test.ts) checks inference, filtering, building parts and window ownership.
- [DB round trips](../../../autk-db/test/vector-loading.test.ts) cover nulls, clipping, updates, mixed tables and failed replacements.
- [Renderer parity](../../../autk-compute/test/pipelines/render/render-layer-parity.test.ts) and [geometry packing](../../../autk-compute/test/workspace/stdlib/data/pack-geometry.test.ts) cover the separate render and row-processing paths.
- [Map picking](../../../autk-map/test/render-order.webgpu.ts), [Compute WebGPU](../../../autk-compute/test/pipelines/render/render-webgpu-cases.ts) and [Plot identity](../../../autk-plot/test/feature-identity.browser.ts) exercise browser behavior.
- [Gallery D07](../../../gallery/src/autk-map/mixed-collection.html) uses ten rows in one DB table. Switch roles and hover over mapped features. The unlocated survey record stays in the list in every view.
