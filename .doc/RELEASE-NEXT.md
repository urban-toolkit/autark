# Autark · Next release

**Unreleased · Changes since [Autark 5.0.0](https://github.com/urban-toolkit/autark/tree/27750076fdacf02151cc8eb27947717d54d32c59)**

A selection can now follow the same building through a database query, a sorted chart, a map and a GPU analysis. The new `autk-ui` package brings responsive workspaces and shareable view state to the toolkit. Compute adds 16 built-in algorithms, raycasting and a workspace for composing GPU operations.

The main upgrade work for 5.0.0 applications is updating feature references and numeric brush bounds. The examples below use the new APIs.

[Migration](#migration) · [Core](#autk-core) · [DB](#autk-db) · [Map](#autk-map) · [Plot](#autk-plot) · [Compute](#autk-compute) · [UI](#autk-ui) · [Umbrella](#autk)

## Migration

Upgrade the Autark packages you use together. The table compares the public APIs shipped in 5.0.0 with the upcoming release.

| In 5.0.0 | Upgrading your application |
| --- | --- |
| Map picks and highlights used component numbers. Plot selections and mark `autkIds` used source row positions. | Pass top-level `feature.autkId` values for selection, hover, tooltips and hidden features. Call `ensureAutkIds` before deriving views. Use `getFeatures(collection, selection)` to read selected records. |
| `map.updateThematic` matched by GeoJSON `feature.id` when available on both sides and otherwise used row order. | Preserve `autkId` on every input row. Every rendered feature needs a matching value. Join independent sources explicitly by a stable key first. |
| Geometry and components used `featureIndex`. Window layouts used `sourceFeatureIndex`. | Read `autkId` on geometry and components and `sourceAutkId` on windows. Regenerate window IDs built from parent positions. Drop the parent row argument from geometry collection triangulators. Polyline width callbacks now receive the owning ID as their second argument. |
| Raw Map meshes could expose component numbers through picking. | Supply an `autkId` on every component for feature interactions. For unassociated meshes, use `setComponentSelection` and `setSkippedComponents`. |
| Compute viewpoints and camera samples used `collectionIndex`. Render aggregation used the row position when no object key was supplied. | Read `autkId` on viewpoints and samples. Default render object keys now use the session ID within the layer. Keep `objectIdProperty` for explicit domain keys. |
| Plot provenance shares were keyed by source position. `checkProvenance` and `checkProvenanceReport` took a feature count. | Read `shares?.[id]` using the session ID. Pass `getFeatureIds(collection)` as the first argument to either validator. Custom transforms should preserve all contributing IDs. |
| Map click and hover listeners assumed an array of session IDs. | **Breaking.** Check `event.kind === 'feature'` before forwarding `event.selection` to Plot. For `'tile'`, use the immutable `TileSelection` and XYZ addresses. Clicks always include `hit` (or `null`). |
| The layer menu cleared selections without an event. Giving Click to a layer also cleared the highlights of all the others. | Expect `MapEvent.CLICK` with an empty `selection` for the layer that lost Click, also from `map.controls.layers.setInteraction()`. With `pickOn: 'both'` this event has no `gesture`. Highlights that code sets on layers without Click now stay. |
| Numeric brush axes stored data bounds in `range`. | Rename `range` to `domain` in X and Y event handlers and saved brush data. Keep the values unchanged. Pixel coordinates and categorical `keys` keep their meanings. |

**Saved selections.** A 5.0.0 row number can be recovered only with the original collection order. A component number also requires the original mapping from geometry to feature. Recover the stable domain key from that source, then resolve it against the newly loaded data. Clear the selection if the mapping is unavailable. Never interpret an old position as a session ID.

**Brush coordinates follow D3 conventions.** The `domain` describes **data space**, such as lot areas in square feet. The `range` describes **visualization space**, such as pixel positions along an axis. A brush selecting lots from 2,000 to 5,000 square feet now stores `domain: [2000, 5000]`. Those bounds stay the same when the chart resizes, even as their pixel positions change.

## autk-core

### Carry identity across views

A map and a chart can show different subsets of the same source. Core assigns missing IDs in place and validates existing IDs. A session ID is a nonnegative safe integer, including zero. Selecting B and C on the map highlights C in a chart containing only C and A.

```ts
import { ensureAutkIds, getFeatures } from '@urban-toolkit/autk-core'
import type { FeatureCollection } from 'geojson'

const lots: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: ['A', 'B', 'C'].map(key => ({
    type: 'Feature', geometry: null, properties: { key },
  })),
}
const source = ensureAutkIds(lots)
const selected = source.features.filter(f => f.properties?.key !== 'A').map(f => f.autkId)
const chart = { ...source, features: source.features.filter(f => f.properties?.key !== 'B').reverse() }
console.log(getFeatures(chart, selected).map(f => f.properties?.key)) // ['C']
```

With TypeScript, `IdentifiedCollection` exposes `feature.autkId` directly. The ID stays typed through property edits, reprojection of identified data and Compute results. For DB output, narrow `await db.getLayer(name)` with `isVectorFeatureCollection` first because compact raster cells have no feature IDs.

Use `isAutkId(value)` to check the numeric representation. A valid number can still be absent from a collection. For repeated lookups use `indexFeatures(lots).get(id)` and keep the index while the source features and their IDs remain unchanged. A building and all its rendered parts share one ID. Selecting any part selects the building once.

Assign IDs before cloning a source. When Map and Plot share the same identified data, a click can go straight to the receiving view even if its records were sorted or filtered.

```ts
import { MapEvent } from '@urban-toolkit/autk-map'

map.events.on(MapEvent.CLICK, ({ kind, layerId, selection }) => {
  if (kind === 'feature' && layerId === 'lots') plot.setSelection(selection)
})
```

Two independent loads of an unidentified file require explicit matching by a stable domain key. For a bookmark, save the parcel key `C` and resolve it after loading. The neighborhood gallery examples use NTA 2020 codes in links. The Urbane tutorial caches sky exposure by OSM way ID. The Urbane application assigns each road segment its own session ID and keeps the parent road ID for provenance.

### Preview edits and share geometry rules

`applyCollectionChanges` takes a batch of property edits and returns a preview with a change summary. The application can discard the preview or persist the same edits through DB. A path such as `['compute', 'score']` addresses a nested value. Setting a value to `null` keeps the key. Unsetting it removes the key.

Map, Compute and Urbane share building part and wall elevation rules. A part with four levels can override the building's 30 m height. At 3.4 m per level its wall top is 13.6 m. Empty height and base fields now leave other tags and inherited values available. Applications still choose how to handle missing heights. [Core guide](../autk-core/README.md#building-parts)

Raised building parts now have downward-facing floors. Shadows keeps these triangles as occluders and excludes them from the area used to average shade over roofs and walls. Rebuild cached building meshes and rerun affected shadow analyses. Source data and saved selections require no changes.

## autk-db

### Preserve identity across queries

Vector tables now store session IDs in the reserved `__autk_feature_id` column. Existing tables acquire IDs on first access. Repeated exports, projections and spatial joins preserve the IDs of retained entities. A matched `updateTable` patch may omit the ID. A replacement must carry the IDs you want to preserve.

Use `deriveLayer` for a vector projection. Choose `preserve` for the same entities, `new` for splits or `group` for aggregates. DB assigns new entities fresh IDs and records the contributing source IDs in `feature.sourceAutkIds`.

```ts
await db.deriveLayer({
    sourceTableName: 'roads', outputTableName: 'long_roads', identity: 'preserve',
    clauses: 'WHERE ST_Length(src.geometry) > 100',
});
```

### Ask the same question of a sample and the full table

Urban Chronicles can draw 4,000 lots while the only qualifying lot lies outside that sample. Parse a typed filter once. Evaluate it against the visible records and send it to `getLayer` for the full population.

```ts
import { parseFilter, evaluateFilter } from '@urban-toolkit/autk-core'
import type { AutkDb } from '@urban-toolkit/autk-db'
import type { FeatureCollection, Geometry } from 'geojson'

export async function findLots(db: AutkDb, sample: FeatureCollection<Geometry | null>) {
  const filter = parseFilter(
    { op: 'range', field: 'area', min: 2000, max: 5000 },
    { area: 'number' }, { nulls: 'sql' },
  )
  const visible = sample.features.filter(f =>
    evaluateFilter(filter, { read: key => f.properties?.[key] }) === true
  )
  const all = await db.getLayer('lots', { filter })
  return { visible, all }
}
```

Both endpoints count. Under SQL null semantics only an explicit match passes. An empty ID filter selects nothing. Omitting the filter selects the whole layer. For custom queries, `filterSql` binds field names to trusted columns. Use `patchProperties` to commit edits to identified vector rows in one transaction.

### Show which OpenStreetMap layer is loading

`db.loadOsm()` now calls `onProgress('loading-layer', layer)` for each distinct built-in layer, including the surface mask. It calls `onProgress('clipping-layers')` once before clipping other built-in layers. Callbacks that accept only the phase still work. Add both cases to exhaustive switches and lookup tables keyed by `LoadingPhase`. See the [Overpass and PBF example](../autk-db/README.md#openstreetmap-areas-bounding-boxes-and-surface).

### Deploy workers and WebAssembly under a URL prefix

Vite can emit DuckDB assets from the installed package and resolve their URLs under the configured base. The gallery, tutorial and demo apps use this setup. Applications still control when to open the database.

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import { autarkDbAssets } from '@urban-toolkit/autk-db/vite'

export default defineConfig({ base: '/city/', plugins: [autarkDbAssets()] })
```

```ts
// Browser entry
/// <reference types="@urban-toolkit/autk-db/vite/client" />
import { AutkDb } from '@urban-toolkit/autk-db'
import { duckdbBundles } from 'virtual:autark-db-assets'

const db = new AutkDb()
await db.init({ duckdbBundles })
```

Existing `assetBaseUrl`, custom bundles and CDN configurations continue to work. [DB guide](../autk-db/README.md)

## autk-map

### Explore a GeoTIFF by tile

Open a Cloud Optimized GeoTIFF with [`createCogTileSource()`](../autk-map/README.md#numeric-raster-tiles).
Use `loadTiles()` and `updateColorMap()` with an explicit continuous domain, or supply custom
color stops. Switch bands with `updateRasterBand()` and read full-resolution samples with
`source.identify()`. [B04](../gallery/src/autk-map/numeric-tiles.ts) demonstrates all three
bands of a local file. Numeric tile layers default to a 256 MiB texture budget each.

### Set the raster palette before drawing

[Scalar rasters](../autk-map/README.md#raster-layers) now compute colors on the first RGBA read. Loading a band and immediately changing its palette colors the cells once. Map keeps a copy of the samples, so applications can reuse their input buffers. Call `updateRaster()` to publish changes to the band.

### Save and animate a geographic view

Pass `bearing` and `pitch` in degrees to `setView()` or `flyTo()`. Save the current [geographic view](../autk-map/README.md#save-and-animate-a-geographic-view) with `getView()` and pass it back to either method. The projection stays separate. Existing calls without angles still look straight down with north at the top.

### Navigate and draw by touch

For devices with a touchscreen and a mouse, set [`pickOn: 'tap-or-double-click'`](../autk-map/README.md#picking-and-hover). Urbane uses this option to accept one finger tap or a mouse double-click on the same map. Existing gesture settings and the double-click default are unchanged.

Use [two-finger gestures](../autk-map/README.md#touch-navigation-and-drawing) to zoom and orbit. Set `touchOrbit` to `'twist'` for rotation around the fingers or `'off'` for pinch zoom alone. The built-in selection toolbar can finish or cancel a polygon. Deleting a region or arrow requires a confirmed tap.

Clicks and taps on buildings now respect other 3D layers. A building hidden behind another roof no longer receives the pick.

### Take a picture of the finished map

`map.getTileStats(id).idle` now waits for the frame that draws the last tiles. In 5.0.0 it turned true as they arrived, while the map still showed coarser ones in their place. A page that captures the canvas once `idle` is true needs no extra wait. [Map guide](../autk-map/README.md)

### Keep the ground in view

A selected or hovered area now lets the ground show through as its layer does, at half strength at least. In 5.0.0 it was opaque, so choosing an area drawn faintly over an aerial photo covered the photo. Opaque layers look as before, and so do selected lines, points and buildings.

### See thin lines on terrain

Borders and thin lines on a map with terrain now look as they do on a flat map, however small the canvas. In 5.0.0 the layers were drawn at a fixed size of 2,048 or 4,096 pixels and then shrunk to the canvas, which left gaps in them or nothing at all. In a tilted view they now fade with distance instead of breaking up. A photo on a small terrain map looks a little smoother than before, and asks for fewer tiles. [Terrain options](../autk-map/README.md)

### Capture selections with the map

The canvas now holds the flow arrows of named selections, as it does their regions, so a picture of the map shows both. The arrows lie on terrain and pass behind buildings, and they keep their size in pixels as the map zooms. [Map guide](../autk-map/README.md#picking-and-hover)

What `RegionDrawer` shows is in the canvas too, and stays under the pointer on a page that scales the map. In 5.0.0 arrows and drawings were SVG elements over the canvas: code that looked for the shapes inside `.autk-selection-overlay` or `.autk-draw-overlay` finds none now.

### Use one projected workspace

Map and DB already supported a configurable workspace CRS in 5.0.0. This release aligns building heights and terrain with the horizontal units of that workspace. Choose the projection and precision before loading data and pass the same CRS to Map and Compute building layers. A proximity radius of 300 in this Manhattan study means 300 UTM grid meters. A workspace in feet uses feet and square feet for horizontal distances and areas.

```ts
import type { AutkDb } from '@urban-toolkit/autk-db'
import { AutkMap } from '@urban-toolkit/autk-map'

export async function openMap(db: AutkDb, canvas: HTMLCanvasElement) {
  await db.setWorkspace('manhattan', { crs: 'EPSG:32618', precisionGrid: 0.01 })
  const { crs } = db.getWorkspaceConfiguration()
  const map = new AutkMap(canvas, { crs, pickOn: 'click' })
  await map.init()
  return map
}
```

EPSG:3395 remains the default. Map converts building elevations from meters to projected units to align with terrain. A 30 m building rises about 98.425 US survey feet. Horizontal reprojection preserves existing Z values. Choose the CRS and vertical datum appropriate for the study.

### Load WMS and ArcGIS imagery by bounds

Pass `wms()`, `arcgisImage()` or `arcgisMap()` to `map.loadTiles` as the source. WMS and ImageServer can request an image CRS independently of the workspace. Custom templates accept `{bbox-epsg-3857}` or `{bbox}` with an optional `{crs}`. Existing XYZ and TMS sources keep their behavior. See [WMS servers and ArcGIS image services](../autk-map/README.md#wms-servers-and-arcgis-image-services).

### Control the map from another view

Double-click remains the default for picking. Use `pickOn: 'click'` for a single click or tap. A pick on any part of a multipart building now identifies the whole building. When the clicks move to another layer, what is selected on the first can stay lit: `map.updateRenderInfo('roads', { isClick: true }, { keepSelection: true })`.

`map.controls.layers`, `legend` and `selection` expose state, commands and subscriptions even with `showUi: false`. Native controls and custom panels can share a model. `RegionDrawer.setBoundary` keeps a completed area visible while drawing its replacement. On flat maps, `boundaryPlacement: 'ground'` puts its dashed outline and vertices below buildings. [Map guide](../autk-map/README.md)

### Look at another layer through a lens

`map.setLens(bounds)` puts a rectangle on the ground that people drag and resize. The layers marked `isLens` are drawn inside it alone, over the map around it. Any layer that lies flat can be in the lens: rasters, tiles, areas, lines and points. Moving the rectangle reuses layer geometry on flat maps and terrain. Maps side by side share one lens by following `MapEvent.LENS`. [Map guide](../autk-map/README.md#look-at-another-layer-through-a-lens) · [MAP19](../gallery/src/autk-map/map19.ts)

Use [named lenses](../autk-map/README.md#compare-named-regions) to compare circles, rectangles and polygonal areas in one view. Press L on the focused canvas to edit with the keyboard. Buildings require an explicit choice of vertical clipping or whole features. Existing rectangular lens calls continue to work. Saved views can store the versioned lens snapshot alongside their layer settings. The Gallery redirects the old I04 page to MAP19. Compare satellite bands in [MAP20](../gallery/src/autk-map/map20.ts) and building rules in [MAP21](../gallery/src/autk-map/map21.ts).

An outline that runs behind the camera of a tilted map, such as one kept by `RegionDrawer.setBoundary`, is now drawn up to there. In 5.0.0 the whole edge was missing.

### Select imagery and numeric tiles

Use `pickZoom` with `loadTiles` to select a fixed grid through camera and style changes.
The map uses the same click, hover and control APIs for features and tiles. Check the
event kind before using the selection. For example, two layers at the same selection zoom
can share a region without enumerating its tiles.

```ts
map.updateRenderInfo('imagery', { isClick: true, isHover: true })
map.events.on(MapEvent.CLICK, event => {
  if (event.kind === 'tile' && event.layerId === 'imagery') {
    map.setSelection('temperature', event.selection)
  }
})
```

Save a tile selection as its zoom and an array from `selection.blocks()`. Restore it with
`setSelection` at that zoom. Existing saved feature keys need no conversion.
[Tile selection and limits](../autk-map/README.md#selecting-tiles)

## autk-plot

### Scroll a page with interactive charts

Try [P13](../gallery/src/autk-plot/touch-charts.html) to brush one of three linked charts with a finger. Switch back to Scroll to move the page while keeping the selection.

Choose [`touchMode`](../autk-plot/README.md#touch-and-resizing) to allow page scrolling throughout the chart or outside its brush areas. The default preserves existing touch behavior. A canceled brush restores the previous selection and its shares. With automatic width, use `preserveBrushOnResize: 'data'` to keep supported brushes aligned with the same data values.

### Link a category bar to the map

Use the same category field for the first axis and `attributes.color` in a `binning-1d` count chart. A shared categorical palette can then give buildings and their bars matching colors. Use [whole-mark hover](../autk-plot/README.md#hovering-marks) to make a single building visible in a large aggregate. The default still shows the building's share.

An empty `labels.title` now hides the title. Omit the field for the chart default. Titles and series legends share the available vertical space. When a compact chart cannot fit both, its title remains available to assistive technology.

### Restore the meaning of a brush

The new `setBrushExtent()` method restores a brush from data, pixel or normalized coordinates. Brush events expose the interaction phase so an application can wait for `end` before running an expensive query.

When an axis doubles from 10,000 to 20,000, an area filter of 2,000–5,000 should move from 20–50% to 10–25% of the chart. Save the numeric domain and pass only `data` to project it onto the current scales. Enable the corresponding brush event on the chart.

```ts
import type { AutkPlot } from '@urban-toolkit/autk-plot'

export function restoreArea(plot: AutkPlot) {
  const result = plot.setBrushExtent({
    data: { x: { kind: 'numeric', domain: [2000, 5000] } },
  })
  if (!result.applied) console.warn(result.reason)
}
```

Replay is silent. A partially visible range clips to the chart. Keep the original bounds for the query. If the range misses the domain entirely, the previous brush stays in place. Categorical brushes accept ordered keys. Supply `selection` separately when only some features in a category qualify.

A brush on an axis of parallel coordinates now selects exactly the lines whose value on that axis lies inside it. In 5.0.0 it also took lines that ran through the brushed values up to 10 px beside the axis, so expect fewer lines near the ends of a brush.

Urbane now reuses its plots for score changes and links axis colors to Map through public style events. Pulse keeps normalized bounds when the intended selection is a fraction of the ranking. [Plot guide](../autk-plot/README.md#restoring-a-brush)

### Show a chart at any size

A page can scale a chart, as a canvas that zooms does. Axis titles and crowded tick labels now keep the place they have at full size. In 5.0.0 a chart drawn while the page showed it small put its titles too far out, where the edge could cut them.

## autk-compute

### Analyze a collection or compose your own GPU passes

The 5.0.0 entry points `gpgpuPipeline()` and `renderPipeline()` remain available. The engine now includes **16 built-in algorithms** for statistics, scaling, PCA, clustering, neighborhood analysis, density, regression, classification and shortest paths. Use `listAlgorithms()` to discover them, `run()` for a result and `fit()` for a reusable model. A fitted `pipeline()` carries learned preprocessing into prediction.

Four buildings have a mean height of 7 m. How much height exceeds an 8 m limit? The first pass calculates the excess per building. The second adds those values on the GPU. Only the total returns to JavaScript.

```ts
import { AutkComputeEngine } from '@urban-toolkit/autk-compute'
import type { FeatureCollection } from 'geojson'

const buildings: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: [2, 4, 10, 12].map(height => ({
    type: 'Feature', geometry: null, properties: { height },
  })),
}
const engine = new AutkComputeEngine()
const excess = await engine.workspace(async gpu => {
  const pass = await gpu.gpgpuPipeline({
    collection: buildings, variableMapping: { h: 'height' },
    wgslBody: 'return max(h - 8.0, 0.0);',
  })
  const total = await gpu.reduce(pass.output, 'sum')
  return (await gpu.read(total))[0]
})
console.log(excess) // 6
```

- Register one algorithm definition for JavaScript results and GPU composition. External authors can use the same public workspace operations as the built-ins. Structured fields accept geometry, time series, images and tensors.
- Bound memory with batches for supported statistics, scalers and independent predictions. Inspect live and peak matrix bytes through `gpu.memory`. Reuse spatial indexes for neighborhood queries.
- Choose `renderPipeline()` for image coverage or visibility and `raycastPipeline()` for intersections. Prepare repeated queries with `prepareRender()` or `prepareRaycast()`. Rebuild after geometry edits and dispose of finished scenes. Supply the building layer's `crs` when heights require conversion to scene units.

### Batch camera samples for visibility

`renderPipeline()` and `ComputeRender` share one render pass across the camera samples in each batch. The renderer [sizes batches](../autk-compute/README.md#camera-samples-and-render-batches) by scene complexity and device limits. Class shares, object visibility and coverage still aggregate by viewpoint ID across batches.

### Count pixels by your own classes

Set `countAs` on a render layer to count its pixels under a name other than its `type`. Tree crowns drawn as buildings can now count as trees. Layers with the same name add up. [Class example](../autk-compute/README.md#count-pixels-by-your-own-classes)

### Give each viewpoint its own cameras

The `sampling` option points every viewpoint in the same directions. Pass `viewpoints.samples` in its place to supply the cameras yourself, such as the view from each photo along its own bearing. Each sample names its viewpoint by `autkId`. Each result covers all samples for that viewpoint. Explicit cameras support viewpoints with null geometry. Supply XYZ positions in the same projected workspace and units as the scene. [Camera example](../autk-compute/README.md#give-each-viewpoint-its-own-cameras)

TypeScript now distinguishes generated views from explicit cameras. If a general `RenderPipelineParams` annotation widens the result to include null geometry, use `satisfies RenderPipelineParams` on the request to retain the specific mode. Replace interfaces extending `RenderViewpoints` with an intersection type. Saved data needs no changes. The public `buildCameraMatrices` helper rejects zero-length and nonfinite directions.

### Identify blockers and trace routes

Object visibility metrics expose `layerId`, `autkId` and the string `objectId` directly. This lets a map select a building even when the analysis uses a custom object key. [Skyline example](../gallery/src/autk-compute/compute07.ts)

For point observers, call `result.hitById(observer.autkId)` to find a blocker. Use `{ direction: 1, rank: 2 }` as the second argument for the third hit along the second direction. The new raycasting pipeline returns `layerId` and `autkId` for a hit on a feature layer. The observer keeps its own ID. For point samples, use `result.sampleById(id, direction)` for counts and truncation. For repeated queries, call `await scene.createFeatureCounts(gpu)`, accumulate with `await counts.add(options)` and retrieve the totals with `await counts.read()`. For a raw triangle mesh, `ownerIndices` and `hit.ownerIndex` describe local mesh ownership. [Building attribution example](../gallery/src/autk-compute/compute12.ts)

Compute captures feature inputs at submission. A later edit to geometry, properties, membership or neighbors cannot change a pending result. Spatial weights and feature sets use session IDs for both keys and members. The shortest-path algorithms report `properties.compute.predecessor` as an ID. A source points to itself and an unreachable destination has a null predecessor. [Pharmacy route example](../gallery/src/autk-compute/pharmacy-routes.ts)

Extensions built against the development version should replace packed predecessor rows with `gpu.shortestPaths` and return the opaque reference in `references`. Declare `featureReferences: ['predecessor']` on the algorithm and use `result.references?.predecessor.get(id)` on the host. For feature layers, replace packed pixel indices with the `feature` channel and `featureAt(pixel)` or `readFeatures()`. Read directional results by ID with `result.byId`. Recompute saved positional results from the original source and reconnect independent loads by stable domain keys.

Shadows combines ordered observations with `reduceRuns()` for continuous shade and uses ray hits for attribution. Depth estimates depend on sampling and resolution. Its forward and inverse paper adapters remain experimental. [Compute guide](../autk-compute/README.md) · [104 runnable examples](COMPUTE-EXAMPLES.md) · [Reference checks](../test/README.md#compute-numerical-references)

## autk-ui

### New standalone package

`@urban-toolkit/autk-ui` has no runtime dependencies. Use `choices` and `bindUrl` to share view state, `linked` to coordinate views, and `Latest` to prevent a slow request from replacing newer results. Import controls and layout primitives from `@urban-toolkit/autk-ui/dom` and opt into the shared stylesheet.

### Size controls for the primary pointer

The [UI stylesheet](../autk-ui/README.md#touch-sized-controls) gives standard buttons a 44 × 44 CSS pixel minimum target on coarse primary pointers. Compact headers reserve room for the larger controls. Collapsed grid tracks adjust when the primary pointer changes, even if the window stays the same size.

### Keep the same views across screen sizes

Use `workspaceLayout` for a new workspace or `bindWorkspace` for existing elements. This layout keeps the map in the background, pins a legend above the mobile inspector and moves the same chart from a desktop side panel into the inspector.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { workspaceLayout } from '@urban-toolkit/autk-ui/dom'

const layout = workspaceLayout({
  title: 'Districts',
  panels: {
    map: { content: document.querySelector<HTMLElement>('#map')!, desktop: 'background' },
    key: { content: document.querySelector<HTMLElement>('#key')!, desktop: 'bottom', mobile: 'pinned' },
    chart: { content: document.querySelector<HTMLElement>('#chart')!, desktop: 'right', mobile: 'inspector' },
  },
  desktop: { right: { width: 400, resizable: true } },
  mobile: { below: 800 },
})
layout.element.style.height = '80dvh'
document.body.append(layout.element)
```

The mobile inspector opens over the map by default. Content fits the available height until the user resizes it. Explicit height preferences follow the current content. A width adjustment preserves automatic height. Use `layout.getState()` and `layout.restore(snapshot)` to persist a layout in application storage.

Urbane, Pulse and Shadows use shared controls, styles and interaction behavior. Tabs keep plots mounted. Camera and region codecs support restoring view state from links. The root entry works without a DOM. [UI guide](../autk-ui/README.md) · [Component contracts](../autk-ui/README.md#component-contracts)

## autk

### Add controls without duplicating map state

The umbrella adds `ui` alongside the five namespaces shipped in 5.0.0. Import the UI state APIs from `@urban-toolkit/autk/ui` and optional map controls from `@urban-toolkit/autk/map-ui`. The following panel follows layer visibility and ordering, including changes made by the native map UI. Reordering preserves keyboard focus.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import type { AutkMap } from '@urban-toolkit/autk/map'
import { layerPanel } from '@urban-toolkit/autk/map-ui'

export function mountLayers(map: AutkMap, host: HTMLElement) {
  const panel = layerPanel(map.controls.layers)
  host.append(panel.element)
  return () => panel.dispose()
}
```

Install `@urban-toolkit/autk-ui` directly when importing its stylesheet. Use `legendPanel` and `selectionToolbar` for the other two models. Standalone Map works independently. [Umbrella guide](../autk/README.md)

## Verification for contributors

The seven packages now have independent checks for public behavior. Vitest runs Node, DOM and WebGPU cases. Playwright covers complete pages, accessibility and cross-browser behavior. Focused commands such as `npm run test:browser -- autk-ui/` select a group explicitly. Package checks also compare runtime exports and object identity in ESM and CommonJS. [Testing guide](../test/README.md)

Run `npm run hooks:install` once for each clone. The pre-push hook verifies outgoing commits using the same PR, main and release checks as GitHub Actions. See [local verification](../test/README.md#verify-before-pushing).

Use `npm run test:plan` to explain the Git selection and `npm run test:affected` to build and run it. Pull requests, main pushes and manual CI runs use the shared selection policy, including applicable browser and WebGPU behavior. The weekly run has been removed. Start **Verify npm release** manually on main for full correctness and coverage. Staging and finalization verify the exact release attempt that produced the tested packages. [Execution policy](../test/EXECUTION.md)
