# Autark 5.0.0-rc.1 — Release & Migration Notes

Status: **release candidate (prerelease, not yet published)**. All six coordinated packages will be published together under the `next` npm dist-tag at version `5.0.0-rc.1` without moving stable `latest`:

- `@urban-toolkit/autk-core`
- `@urban-toolkit/autk-db`
- `@urban-toolkit/autk-compute`
- `@urban-toolkit/autk-map`
- `@urban-toolkit/autk-plot`
- `@urban-toolkit/autk` (umbrella package)

```bash
npm install @urban-toolkit/autk@5.0.0-rc.1
# or via the prerelease dist-tag:
npm install @urban-toolkit/autk@next
```

Autark 5.0.0 is a **major release** containing breaking API unifications, a rewritten registered-plot and provenance engine, raster tile basemaps, streamed 3D terrain, native map selection/region editing, named selections with DuckDB SQL compilation, full arbitrary CRS support via Proj4js, SQL safety hardening, and strict runtime/packaging guarantees across browsers, Node.js, npm, and non-hoisted pnpm.

---

## Highlights & New Features Since 4.1.1

### `@urban-toolkit/autk-core`
- **Named selections & containment helpers:** Added `NamedSelection`, `SelectionEvent` (`CHANGE`), `Place` (`string | number` feature IDs or WGS84 `Ring` regions), `Flow`, `moveRegion()`, cascading flow cleanup on `removePlace()`, `placeKey()`, `samePlace()`, `ringKey()`, `pointInRing()`, and `pointInGeometry()` (supporting `Polygon`, `MultiPolygon`, and `GeometryCollection` with OGC `ST_Covers` boundary semantics).
- **Arbitrary CRS & Proj4js reprojection:** Added `DEFAULT_WORKSPACE_CRS`, `registerCrs()`, `createCoordinateTransform()`, `reprojectPosition()`, `reprojectBounds()`, `reprojectFeatureCollection()`, `crsScaleAt()`, `crsMetresPerUnit()`, and `isSupportedCrs()`, with bounded LRU transform caching and polar-safe scale stepping.
- **Camera projection & state persistence:** Added persistent `'orthographic'` projection (`setProjection()`, `getProjection()`, `setOrthographicBounds()`), `saveState()` / `restoreState()`, adaptive near/far depth range on zoom/tilt, and ground-plane ray helpers (`getWorldRayDirection()`, `getGroundPoint()`).
- **Elevation validation & color palettes:** Added elevation outlier/discontinuity validation helpers (`validateElevationGrid`, `resolveElevationValidation`, etc.) and custom sequential/diverging/categorical palette support (`ColorMapOptions`, `CustomColorPalette`).

### `@urban-toolkit/autk-db`
- **Database lifecycle & resource isolation:** Added idempotent `AutkDb.destroy()`, deduplicated and rollback-safe `init()`, guaranteed worker termination on failed instantiation, and per-instance `RasterStore` isolation (removing the former global raster store singleton).
- **Self-hosted browser assets & `AutkDbInitOptions`:** Browser `AutkDb.init(options?)` now defaults to sibling self-hosted DuckDB-Wasm assets on ordinary `file:`/`http:`/`https:` hosts (only selecting jsDelivr automatically on module-transform CDNs such as `esm.sh`, `esm.run`, and `cdn.skypack.dev`). Added `AutkDbInitOptions` (`assetBaseUrl`, `duckdbBundles`, `useCdn`) and structural `DuckDbBundle` / `DuckDbBundles` types (avoiding leaking `@duckdb/duckdb-wasm` declaration graphs into strict consumers).
- **Named-selection SQL compilation:** Added `selectionSql()` and `regionPredicate()` to compile `NamedSelection` places and flows into DuckDB `WHERE` predicates for both scalar `[lon, lat]` point tables and projected DuckDB `GEOMETRY` columns (`geometry` + `crs`), with closed/non-self-intersecting ring validation and quoted identifiers.
- **SQL construction safety:** Audited and hardened identifier/literal quoting across workspaces, CSV/JSON/GeoJSON/GeoTIFF/OSM loaders, spatial joins, updates, reads, drops, and single-statement `rawQuery()` boundaries (see [DB-SQL-SAFETY.md](DB-SQL-SAFETY.md)).
- **Heatmap & OSM enhancements:** Added optional Gaussian heatmap smoothing (`smoothingSigma`), distinct per-band heatmap labels, OSM `tagSets` support for local PBF extracts, configurable Overpass endpoint URLs, Overpass 502 retries, and categorical RGB GeoTIFF imports (`categoricalRgb`).
- **Node.js runtime hardening:** Fixed `HttpCache` (`globalThis` instead of `self`), worker startup under `node --input-type=module`, keyed listener removal, and startup error rejection.
- **Nullable raster layer typing:** `AutkDb.getLayer()` now accurately returns `Promise<FeatureCollection<Geometry | null>>`, paired with the `isVectorFeatureCollection()` type guard.

### `@urban-toolkit/autk-map`
- **Raster tile basemaps:** Added `loadTiles()`, `getTileStats()`, `TILE_SOURCES`, `TileLayer`, tile cache/loader/store, automatic attribution bar, and URL scheme/subdomain validation.
- **Streamed 3D terrain & imagery draping:** Added `loadTerrain()`, `removeTerrain()`, `TERRAIN_TILE_SOURCES`, frame-budgeted terrain composition, elevation validation, imagery preservation outside terrain bounds, and zoom floor clearance above loaded terrain.
- **Native selection editor & drawing tools:**
  - Widened `MapOptions.showUi` to accept `boolean | MapUiConfig` (`{ menu, legend, selection }`, with `selection` hidden by default), plus `map.updateUi()` and `map.uiConfig`.
  - Added terrain-draped `SelectionOverlay` (Arrow, Polygon, Rectangle, Move, Undo, Delete) with terrain-accurate raycast/projection and `NamedSelection` events.
  - Added standalone event-driven `RegionDrawer` / `RegionDrawerEvent` (`REGION`, `ARROW`) with automatic teardown on `map.destroy()`, plus `map.screenToLonLat()` and `map.lonLatToScreen()`.
- **True-color & categorical RGB rasters:** Added three-band RGB raster rendering (`RasterRgbBands`, `RasterRgbRange`) and categorical RGB recoloring.
- **Camera framing, interaction & styling:** Added `fitBounds()`, independent hover (`isHover`, `setHover()`) and optional tooltips (`TooltipProvider`), `getLayerOrder()` / `setLayerOrder()`, custom palettes, refreshed `Light` and new `Dark` built-in map styles, and numeric categorical thematic mapping.
- **Lifecycle & GPU resilience:** Shared GPU device recovery on rejection and `device.lost`, guarded `init()`/`destroy()` and async picking/terrain readback races, scoped per-instance `AutkMapUi` DOM IDs, and shared SSAO texture cleanup on `destroy()`.

### `@urban-toolkit/autk-plot`
- **Unified registered plot & provenance architecture:** Rewrote built-in plots onto a single extensible registry (`registerPlot`, `unregisterPlot`, `registeredPlot`, `hasRegisteredPlot`, `checkPlot`) covering 18+ chart types, granular provenance (`ProvenanceModel`, `compose`, `transpose`, `image`, `cardinality`), three highlight modes, and segregated views.
- **Series grouping, annotations & manual domains:** Added multi-series grouping (`attributes.series`, series-aware linked selection/hover), reference annotations (`setAnnotations()`), manual display domains (`scales`), configurable numeric tick density & formatting (`ticks`, including `ticks.x.format` on numeric category/bucket keys for bar, stacked bar, line, and area charts with `ticks.x.label` taking priority, plus `defaultTickFormat` and `formatSiOrDecimal`), map-compatible `style.colorMap`, and `style.radius` across point-bearing charts (scatterplot, line, area, cumulative, density, radar).
- **Lifecycle & domain hardening:** Atomic rollback and stale hover cleanup in `updateCollection()`, detached host listeners and cancelled resize `rAF` frames on `destroy()`, preserved local series selection across resize, and hardened empty/`NaN`/negative domains.

### `@urban-toolkit/autk-compute`
- **Topology-aware GeoJSON bindings:** Geometry inputs bind directly to `geometry` and expose generated node/point accessors for lines, polygon rings, and nested geometries.
- **Render sampling & GPU robustness:** Stabilized render sampling origins (`ViewOrigin`, `CameraSample`), aligned default polyline/layer widths with `autk-map`, validated dimensions and padded empty feature matrices, propagated GPU errors with partial allocation cleanup, switched timers to `globalThis.setTimeout`, and exported `GpuPipeline`.

### Packaging, Licensing & Gallery
- **MIT license** added to the repository and all six published packages.
- **Packaging & consumer guarantees:** Shared single `@urban-toolkit/autk-core` runtime across ESM/CommonJS/UMD, Node16/NodeNext `.d.ts` path resolution, split map/db browser bundles, strict non-hoisted `pnpm` compatibility, and full public type re-exports across all packages.
- **Prerelease release pipeline:** Coordinated `next` npm dist-tag, GitHub prerelease (`make_latest: 'false'`), remote-tag baseline detection, and pre-staging release-notes validation (see [NPM-RELEASE.md](NPM-RELEASE.md)).
- **Gallery & use cases:** Task-first gallery overhaul, TaxiVis-inspired chart studies, Manhattan taxi flows (`A09`), Urbane scenario redesign with CSV indicators, provenance lab, and interactive notebooks.

---

## Breaking Changes & 4.1.1 → 5.0.0 Migration Guide

Review every item below when upgrading from `4.1.1`.

### 1. Unified CRS Options (`autk-core`, `autk-db`, `autk-map`)
- **Constants renamed:** `DEFAULT_WORKSPACE_COORDINATE_FORMAT` and `DEFAULT_INPUT_COORDINATE_FORMAT` are replaced by `DEFAULT_WORKSPACE_CRS` (from `@urban-toolkit/autk-core` / `@urban-toolkit/autk-db`) and `DEFAULT_SOURCE_CRS` (from `@urban-toolkit/autk-db`).
- **Option names unified:** `WorkspaceConfiguration.coordinateFormat` is now `crs`; loader `coordinateFormat` options are now top-level `sourceCrs`.
- **Map CRS:** Set workspace CRS only in `new AutkMap(canvas, { crs })`; `loadTiles()` and `loadTerrain()` no longer accept a per-call `crs`.
- **Removed alias:** `TileCrs` has been removed; use standard CRS strings (e.g. `'EPSG:3857'`, `'EPSG:3395'`, `'EPSG:4326'`).

### 2. `AutkMap` Constructor, Terrain, Styles & Feature Interaction
- **Constructor options:** Replace `new AutkMap(canvas, false)` with `new AutkMap(canvas, { showUi: false })` (or `{ showUi: { menu: true, legend: true, selection: false } }`).
- **Terrain APIs:** Deprecated terrain enable/disable methods are removed; use `map.loadTerrain(...)` and `map.removeTerrain()`.
- **Explicit mutation error contracts (R10):** `loadCollection()`, `loadTiles()`, `updateThematic()`, `updateRaster()`, `updateRenderInfo()`, and `updateColorMap()` now **throw synchronous `Error`s** on invalid inputs, duplicate layer IDs, or unknown target layer IDs instead of logging to the console and returning silently, while preserving existing map state. `removeLayer('missing')` and repeated `destroy()` remain silent idempotent no-ops.
- **Unified feature interaction:**
  - Enable interaction via `updateRenderInfo(layerId, { isClick, isHover })`.
  - `setSelection(layerId, ids)`, `setHover(layerId, ids)`, and `setSkipped(layerId, ids)` all **replace** the active component-index array (pass `[]` to clear); `setSkipped()` no longer toggles IDs.
  - `activePickingLayer` is renamed to `activeClickLayer`.
- **Effective 2D layer order:** `getLayerOrder()` / `setLayerOrder()` reflect the effective 2D draw order.
- **Built-in styles:** The `'poster'` preset has been removed (requests fall back to `'apple'`; use `setCustomStyle()` for a custom poster palette). `'light'` was refreshed and `'dark'` was added.

### 3. `AutkDb` Return Types, Heatmap Counts, Browser Assets & Cleanup
- **Nullable raster geometry (`getLayer()`):** `db.getLayer()` now returns `Promise<FeatureCollection<Geometry | null>>` because compact rasters intentionally have `geometry: null`. Narrow vector layers with `isVectorFeatureCollection(collection)` before passing them to vector-only APIs.
- **Explicit disposal:** Call `await db.destroy()` when tearing down an `AutkDb` instance to terminate its DuckDB worker and release its `RasterStore`.
- **Browser DuckDB assets:** Ordinary `http:`/`https:`/`file:` deployments now load sibling self-hosted `.wasm`/`.worker.js` files by default rather than silently contacting jsDelivr. Pass `assetBaseUrl`, `duckdbBundles`, or `{ useCdn: true }` to `db.init(options)` if your deployment serves assets elsewhere.
- **Vite dev server (`optimizeDeps.exclude`):** Because `autk-db` now externalizes `@turf/turf` (which transitively depends on CommonJS `fast-deep-equal`), Vite apps that exclude `@urban-toolkit/autk-db` from dependency pre-bundling should also include `'@urban-toolkit/autk-db > @turf/turf'`:
  ```ts
  optimizeDeps: {
    exclude: ['@urban-toolkit/autk-db'],
    include: ['@urban-toolkit/autk-db > @turf/turf'],
  }
  ```
- **GeoTIFF limits & building parts:** Use `maxRasterCells` for GeoTIFF cell limits and provide explicit `geometryIndex` values on `properties.parts[]`.
- **Heatmap `groupBy` & multi-count spatial joins:** Explicit `buildHeatmap()` `groupBy` entries must specify a supported `aggregateFn` (omit `groupBy` or pass `[]` for default nearby-row counts). When `spatialQuery()` counts multiple distinct columns, named counts use qualified keys (`properties.sjoin.count[tableName + '.' + column]`), while `count(*)` retains `properties.sjoin.count[tableName]`.

### 4. `AutkPlot` Registered API, Series-Aware Selection & Colormaps
- **Series-aware selection & provenance shares:** Plot events, `setSelection()`, and `provenance.featureShares()` now key `shares` by feature ID (`shares[id].feature` and `shares[id].series`) instead of a flat array.
- **Configuration cleanup:** Use `ticks` (or field-specific formats) and `style.colorMap` (replacing removed legacy plot tick/colormap options).
- **Colormap type rename:** `ColorMapPatch` in `@urban-toolkit/autk-core` is renamed to `ColorMapOptions`.
- **`updateCollection()` atomicity:** Failed `updateCollection()` calls throw synchronously and roll back the plot to its previous valid collection/domain/selection state.

### 5. `AutkCompute` Topology-Aware GeoJSON Bindings
- Bind GeoJSON shader inputs to `geometry` instead of `geometry.coordinates`, remove array/matrix overrides for geometry bindings, and use the generated geometry node and point accessors.

---

## Cross-Module API Contract Reference

The four functional packages intentionally reflect different execution models (SQL database, GPU map renderer, D3 SVG charts, WebGPU compute). Use this reference to align cross-module code:

### Shared Terminology & Config Shapes

| Concept | `autk-db` | `autk-map` | `autk-plot` | `autk-compute` |
| --- | --- | --- | --- | --- |
| Primary dataset handle | Table name (`outputTableName`) | Layer ID (`id`) | GeoJSON `collection` | GeoJSON `collection` |
| Geometry family | `layerType` | `type` | N/A (tabular/properties) | Inferred from `geometry` |
| Input payload | `geojsonObject` / `geojsonFileUrl` / `csvFileUrl` / `jsonObject` | `collection` | `collection` | `collection` |
| Workspace CRS | `setWorkspace(name, { crs })` (`DEFAULT_WORKSPACE_CRS` = `'EPSG:3395'`) | `new AutkMap(canvas, { crs })` | N/A | Workspace coordinates |
| Input CRS default | `sourceCrs` defaults to `'EPSG:4326'` | `sourceCrs` omitted = already in workspace CRS | N/A | Already in workspace CRS |
| Selection identity | `NamedSelection` (semantic `string \| number` IDs / WGS84 rings / flows) | `SelectionData` (0-based layer component indices) + `NamedSelection` | `SelectionData` (0-based collection indices) + series shares | N/A |

### Attribute Path Roots

Strings referencing feature attributes are **not** interchangeable across modules because each module has a different root:

| Module | Root | Example for `feature.properties.sjoin.avg.temp` |
| --- | --- | --- |
| `autk-db` | Table column / `properties` sub-object (omits `properties.` prefix) | `column: 'temp'` → stored at `properties.sjoin.avg.temp` |
| `autk-map` | Whole GeoJSON `Feature` (includes `properties.` prefix) | `property: 'properties.sjoin.avg.temp'` |
| `autk-plot` | `feature.properties` (properties-relative, omits `properties.` prefix) | `attributes: { axis: ['ntaname', 'sjoin.avg.temp'] }` |

Literal dotted leaf keys (e.g. `sjoin.avg["shadows.jun"]`) are resolved consistently via `valueAtPath()` from `@urban-toolkit/autk-core`.

### Initialization, Cleanup & Error Contracts

| Module | Initialization | Disposal | Error Signaling |
| --- | --- | --- | --- |
| `AutkDb` | `await db.init(options?)` (deduplicated, rollback on failure) | `await db.destroy()` (idempotent) | Rejects returned `Promise` |
| `AutkMap` | `await map.init()` (guarded against mid-init `destroy()`) | `map.destroy()` (idempotent; auto-destroys attached `RegionDrawer`) | Synchronous `throw Error` on invalid explicit load/update calls (state preserved); `removeLayer('missing')` and repeated `destroy()` are no-ops |
| `AutkPlot` | Synchronous `new AutkPlot(host, config)` | `plot.destroy()` (idempotent; detaches listeners & `rAF`) | Synchronous `throw Error` on invalid config or `updateCollection()` (state rolled back) |
| `AutkCompute` | Lazy WebGPU device acquisition per compute call | Shared GPU device managed internally; cleans partial allocations on error | Rejects returned `Promise` |

### Export Stability Tiers

- **Stable application APIs:**
  - `@urban-toolkit/autk-core`: `ColorMap`, `ColorMapDomainStrategy`, `ColorMapInterpolator`, `DEFAULT_WORKSPACE_CRS`, CRS conversion/registration helpers, `Camera`, `CameraMotion`, `EventEmitter`, `NamedSelection`, `SelectionEvent`, `pointInRing`, `pointInGeometry`, `valueAtPath`.
  - `@urban-toolkit/autk-db`: `AutkDb`, `isVectorFeatureCollection`, `selectionSql`, `regionPredicate`, `DEFAULT_WORKSPACE_CRS`, `DEFAULT_SOURCE_CRS`, and all exported parameter/metadata interfaces.
  - `@urban-toolkit/autk-map`: `AutkMap`, `MapEvent`, `TILE_SOURCES`, `TERRAIN_TILE_SOURCES`, `RegionDrawer`, `RegionDrawerEvent`, `SelectionOverlay`, and all exported parameter/layer/style interfaces.
  - `@urban-toolkit/autk-plot`: `AutkPlot`, `PlotEvent`, and configuration/annotation/event interfaces.
  - `@urban-toolkit/autk-compute`: `AutkCompute` and compute configuration/result interfaces.
  - `@urban-toolkit/autk`: Umbrella re-exports and subpath entry points (`/core`, `/db`, `/map`, `/plot`, `/compute`).
- **Advanced & extension surfaces** (supported for custom pipelines, renderers, and plot plugins; may evolve more quickly across minor releases):
  - `@urban-toolkit/autk-map`: `Renderer`, `LayerManager`, `Layer` subclasses, `TileLayer`, `AutkMapUi`, `TerrainDebugOptions`.
  - `@urban-toolkit/autk-plot`: `registerPlot`, `unregisterPlot`, `checkPlot`, `ProvenanceModel`, provenance validators (`checkProvenance`, `checkTransform`), and plot base classes.
  - `@urban-toolkit/autk-compute`: `GpuPipeline`, `ViewOrigin`, `CameraSample`.

---

## Release Verification Checklist (5.0.0-rc.1)

- [x] Coordinated `5.0.0-rc.1` manifests, internal dependencies, and root lockfile prepared via `prepare-release.mjs`.
- [x] `make verify` (lint, build, typecheck across all workspaces, full Vitest suite, and `validate:packages`) passed locally.
- [x] All six `5.0.0-rc.1` tarballs passed `pack:packages` and `test:packages` (isolated npm consumer, Bundler/Node16/NodeNext typechecks, Vite browser bundle, and standalone package installs).
- [x] Full `autk-plot` browser test suite (`node autk-plot/test/run-browser.mjs`) passed in Chrome 158 (**676 passed, 0 failed**).
- [x] Hardware WebGPU tests (`npm run test:webgpu --workspace=@urban-toolkit/autk-compute`) passed on Apple Metal 3 (**26/26 passed**).
- [x] Manual smoke checks completed on gallery (including `A09` Manhattan taxi flows, camera animation, colormaps, temporal hover, spatial joins).
- [ ] Release commit CI succeeded (including strict non-hoisted pnpm on minimum Node 22.14.0) and exact artifacts staged under npm dist-tag `next` (not `latest`).
- [ ] Maintainer approved all six npm stages with 2FA.
- [ ] Public integrity, provenance, `next` dist-tag, six Git tags, and GitHub Prerelease (`make_latest: 'false'`) verified.
- [ ] `NPM_RELEASE_ENABLED` restored to `false`.

Publication follows the [staged release procedure](NPM-RELEASE.md). Do not move stable `latest` until a separately verified `5.0.0` release is approved.
