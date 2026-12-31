<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-map</h1>

  <p><strong>WebGPU-based 2D, 3D, and terrain-aware map visualization library.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-map`** renders interactive 2D/3D urban vector layers, raster overlays, tile basemaps, and streamed 3D terrain on WebGPU, with thematic color mapping, picking, hover tooltips, and region selection tools.

[Quick start](#quick-start) · [Controls](#use-map-controls-outside-the-map) · [Picking](#picking-and-hover) · [API](#api-summary) · [Raster](#raster-layers) · [Terrain](#terrain-and-optional-imagery)

## Installation

```bash
npm install @urban-toolkit/autk-map
```

Requires a WebGPU-enabled browser (Chrome/Edge by default). ESM, CommonJS, and browser-script builds are supported.

## Quick start

Give a canvas with ID `map` a visible width and height. This example renders two points without downloading a basemap. Click a point to get its session ID. Call `map.destroy()` when the view closes.

```ts
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';

const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
const map = new AutkMap(canvas, { crs: 'EPSG:32618', pickOn: 'click' });
await map.init();
map.loadCollection('Stops', {
  type: 'points',
  sourceCrs: 'EPSG:4326',
  property: 'properties.count',
  collection: {
    type: 'FeatureCollection',
    features: [4, 12].map((count, i) => ({
      type: 'Feature', properties: { count },
      geometry: { type: 'Point', coordinates: [-73.98 + i * 0.01, 40.75] },
    })),
  },
});
map.updateRenderInfo('Stops', { isClick: true, isColorMap: true });
map.events.on(MapEvent.CLICK, ({ kind, selection }) => {
  if (kind === 'feature') console.log(selection);
});
map.fitBounds();
map.draw();
```

## Use map controls outside the map

`map.controls` is available with or without the standalone UI. Each model exposes `getState()` and `subscribe(listener)`. Read the initial snapshot when mounting, then read again on each notification. The returned function unsubscribes.

```ts
const { layers, legend, selection } = map.controls
const off = legend.subscribe(() => console.log(legend.getState()?.title))
layers.setVisible('Stops', true)
layers.setInteraction('Stops', true, false) // hover, click
legend.select('Stops')
selection.toggle('rectangle')
off()
```

`layers.setOrder(ids)` uses the map's bottom-first order. `legend.select(null)` clears thematic coloring. Legend snapshots include sampled colors, category labels and normalized tick positions. `selection.undo()` targets the active selection or the last nonempty selection. See the optional [integrated controls](../autk/README.md#compose-map-controls-with-autark-ui) for a ready-made presentation. The standalone build keeps its own controls and requires no UI package.

### Keep a study area visible while drawing

Use `RegionDrawer.setBoundary` to keep a dashed outline and vertex markers while the user draws a replacement. On flat maps, `boundaryPlacement: 'ground'` draws the committed boundary above ground layers and below buildings. The default `'overlay'` draws above everything on the map, as terrain maps and live drawing previews always do. The map draws them all in its own canvas, so a picture of it holds them. Neither placement intercepts picking while the drawing tool is off.

```ts
import { RegionDrawer, RegionDrawerEvent } from '@urban-toolkit/autk-map'

const drawer = new RegionDrawer(map, map.canvas.parentElement!, { boundaryPlacement: 'ground' })
drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => {
  drawer.setBoundary(ring, '#304689')
  drawer.setTool('none')
})
drawer.setTool('polygon')
```

Call `drawer.setBoundary(null)` to clear the outline. Canceling a drawing leaves the outline unchanged.

### Look at another layer through a lens

A lens is a rectangle on the ground that people drag over the map. The layers marked `isLens` are drawn inside it alone, over what is below them, so a second variable can be read in its place without a second map.

```ts
import { reprojectBounds } from '@urban-toolkit/autk-core'

map.loadCollection('humidity', { collection, type: 'raster', property: 'humidity' })
map.updateRenderInfo('humidity', { isLens: true })
map.setLens(reprojectBounds([-42.74, -22.45, -42.35, -22.2], 'EPSG:4326', map.workspaceCrs))
```

Drag the inside of the lens to move it, and a side or a corner to resize it. Escape puts it back during a drag. Everywhere else the map pans as usual, and so it does when no side of the lens is in view. A click inside the lens still picks, a second finger ends the drag and starts a pinch, and a selection tool that is on keeps the pointer. The lens belongs to the ground: it stays in place as the view zooms, turns and tilts, and it follows terrain. Moving the rectangle redraws the flat layers without loading or triangulating them again.

- `setLens(bounds)` takes workspace coordinates, as `fitBounds` does, and `setLens(null)` takes the lens away. `map.lens` returns where it is. Without a lens, its layers are not drawn.
- Rasters, tiles, areas, lines and points can be in the lens. Buildings also need an explicit lensMode to choose how to cut the walls.
- A layer in the lens is picked inside it alone. The layers below it are picked as before.
- Where a raster in the lens has no value, the layers below show through. Put a plain area under it, marked `isLens` too, to tell the two apart.

`MapEvent.LENS` carries `{ bounds, phase, source }`. The phase is `start`, `move` or `end`, as for the camera, and the source is `pointer` for a drag and `api` for `setLens`. Several maps share one lens by following the pointer.

```ts
for (const map of maps) {
  map.events.on(MapEvent.LENS, ({ bounds, source }) => {
    if (source === 'pointer') for (const other of maps) other.setLens(bounds)
  })
}
```

See [MAP19](../gallery/src/autk-map/map19.html) for land cover under a population map.

### Compare named regions

Use `map.lenses` for several regions. `map.controls.lenses` exposes the same operations and subscriptions even with the native UI hidden. A name identifies a region in this map. Feature identity stays with the data.

```ts
import { lonLatToCrs } from '@urban-toolkit/autk-core'
import { MapEvent } from '@urban-toolkit/autk-map'

// In a local metric workspace, such as EPSG:32629 for Lisbon.
const center = lonLatToCrs(map.workspaceCrs, -9.19, 38.73)
map.lenses.set('park', { shape: { type: 'circle', center, radius: 500 } })
map.updateRenderInfo('land_cover', { lensId: 'park' })
const initial = map.lenses.getState()
map.lenses.setVisible('park', false)
map.lenses.restore(initial)
```

- `set(id, options)` replaces one lens. A rectangle takes `bounds`, a circle takes `center` and a positive `radius` in workspace units, and a polygon takes a two-dimensional GeoJSON `Polygon` or `MultiPolygon` in the workspace CRS. Close every ring. Holes are transparent. Use simple rings without intersections. The boundary belongs to the lens.
- Set `visible` or `editable` to false to hide or lock a lens. Set `style.strokeColor` to a CSS color or `style.showHandles` to false. In an overlap, `setOrder(ids)` gives the last lens priority for dragging. The map's layer order controls the painted result. Each layer can reference one lens. Use `lensId: null` to detach it. Removing or hiding a lens keeps its assigned layers hidden until it returns.
- `get(id)` and `list()` return copies. Use `setActive(id)` for keyboard editing, `remove(id)` for one lens and `clear()` for all. `getState()` returns a versioned JSON snapshot of the lenses, order, active name and CRS. Save layer assignments with your application's layer configuration. Restore the snapshot in the same CRS. A different CRS or invalid shape is rejected before any lens changes.
- Subscribe to changes with `const stop = map.controls.lenses.subscribe(refresh)`. Call `stop()` when the control goes away. To link two maps in the same workspace, listen for `MapEvent.LENS_CHANGE` and pass `event.lens` to `peer.lenses.set(event.id, event.lens)`, or call `peer.lenses.remove(event.id)` when it is null. Equal states do not trigger another update. Use the event's `phase` and `source` to distinguish editing from programmatic changes.
- `setLens` and `isLens` use the rectangular lens named `default`. Its original `MapEvent.LENS` reports keyboard changes as API updates. The named event distinguishes `keyboard`, `pointer` and `api`.

Focus the canvas and press **L** to edit. Arrow keys move the active lens. Hold Shift for larger steps. Use **+** and **−** to resize, **Enter** to accept and **Escape** to restore the starting shape. **[** and **]** switch lenses. Tab leaves the canvas. Drag a polygon vertex to reshape it. An edit that would cross another edge leaves the last valid shape in place.

### Cut through a building or keep it whole

```ts
map.lenses.set('block', { shape: { type: 'rectangle', bounds } })
map.updateRenderInfo('buildings', { lensId: 'block', lensMode: 'clip' })
map.updateRenderInfo('buildings', { lensMode: 'feature', lensCriterion: 'intersects' })
```

`clip` cuts walls and roofs vertically at the lens outline. It leaves the section open. The depth, ambient occlusion and picking passes use the same cut. `feature` classifies the horizontal projections of upward-facing roof triangles, including all the parts of each identified building. `intersects` includes buildings touching the lens, `contains` requires the full projection inside it, and `centroid` tests the area-weighted center of those triangles. Overlapping roofs contribute independently to that center. Whole-building classification uses the CPU when the lens changes. Use vertical clipping for a continuous cut through dense scenes.

See [MAP19](../gallery/src/autk-map/map19.ts) for rectangles, metric circles and drawn areas, [MAP20](../gallery/src/autk-map/map20.ts) for comparing two satellite bands and [MAP21](../gallery/src/autk-map/map21.ts) for buildings.

### Place the legend in an inspector

When a scale would cover the map, give the built-in legend a separate container. It follows the active layer and fits the container's width. The default placement is over the lower-right corner of the map.

```ts
const map = new AutkMap(canvas, {
  legendContainer: document.querySelector<HTMLElement>('#legendSlot')!,
});
await map.init();
```

`showUi` still controls whether the legend is enabled. Destroying the map removes its legend and leaves the container in place.

## Reference

### Picking and hover

`MapEvent.CLICK` uses double-click picking by default. To pick with a single click or tap, pass
`pickOn: 'click'` to the `AutkMap` constructor. For a touchscreen used alongside a mouse, set
`pickOn: 'tap-or-double-click'`. One finger tap selects a feature. A mouse or pen requires a
double-click, even when touch is the primary input. The map uses the pointer that started the
gesture. Panning and drawing gestures do not trigger single-click picking.

Both `MapEvent.CLICK` and `MapEvent.HOVER` carry `kind`, `layerId`, and `selection`.
Check `kind === 'feature'` before forwarding session IDs to Plot. A `'tile'` event carries
a [compact spatial selection](#selecting-tiles). A click also reports the exact `hit`
or `null` on a miss or clear. The optional `gesture` distinguishes clicks from double-clicks
when `pickOn: 'both'` is enabled.

Hover leaves the click selection intact. Mirror events with `source === 'pointer'` to
ignore the `'api'` echo from `setHover`. For features, a pointer hover contains one
session ID or an empty array when cleared. Configure
its target with `map.updateRenderInfo(layerId, { isHover: true })`. Click and hover can
be different layers, each exclusive. Set `isHover: false` to stop tracking pointer hover. Optional `map.setTooltip(layerId, id => 'Feature ' + id)` tooltips appear
only when that layer is hovered. Pass `null` to remove the tooltip without
turning off hover. Strings display as text.
Use `map.style.setHighlightColor()` and `map.style.setHoverColor()` to configure the
selection and hover colors. Hover temporarily takes precedence on the hovered feature.
The native layer menu offers Interaction only, Hover, Click and Hover + Click. Taking Click
away from a layer clears its selection. When the menu or `map.controls.layers.setInteraction()`
clears one, the map sends `MapEvent.CLICK` with an empty selection for that layer.
`updateRenderInfo` and `setSelection` send no event.
Highlights that code sets on layers without Click stay when another layer gets it.
See [Selecting tiles](#selecting-tiles) for imagery and numeric rasters.

Canvas captures include named selection regions and flow arrows. Arrows follow the terrain
and pass behind buildings. Clicking a building over an arrow in Delete mode leaves the flow
intact. Outlines and arrows keep their width in pixels as the map zooms.

If you use `SelectionOverlay` directly, `render()` refreshes arrow hit paths immediately and
`scheduleRender()` schedules a refresh for the next frame. Call `map.requestRender()` to
redraw the canvas after a custom change.

For named region selections, pass `selectionColor: '#126a82'` to the `AutkMap`
constructor to use one color for drawing previews and automatically created selections.
Omit it to retain the rotating palette. An explicit color passed to
`createNamedSelection(name, color)` overrides this default.

Click and hover reuse the same offscreen feature-ID image while targeting the same vector layer and view. Camera, geometry, visible feature, or picking size changes refresh the image. In flat on-demand mode, a pointer-only pick does not redraw the visible scene; a changed highlight still triggers a redraw. Terrain mode reuses the ID image when its elevation, surface, and overlay are unchanged, but still prepares the visible terrain frame. A tile layer needs no such image: the map finds the tile from the point of the ground under the pointer.

Pointer interactions work when the canvas or an ancestor is translated or
uniformly scaled with CSS (positive scale). Rotation, skew, mirroring, and 3D
transforms are outside this support.

### Workspace CRS, input CRS, and view

The map and `AutkDb` share the default workspace CRS, **EPSG:3395**. Existing collections
are assumed to already use that projected CRS; coordinates are never guessed. To choose
a different workspace CRS, use `new AutkMap(canvas, { crs: 'EPSG:32618' })`.
Any horizontal CRS understood by Proj4js can be used: register additional definitions before
creating the map. There is no fixed CRS whitelist. Terrain needs projected linear coordinates
rather than angular degrees; elevation meters are converted to the workspace's linear units.

`setView()` positions the camera independently of loading data. Its center is always WGS84,
with named latitude/longitude fields, and zoom uses a 256-pixel Web Mercator reference tile.
On an empty map it establishes the projected origin. Subsequent calls preserve that origin.
Pass `projection: 'orthographic'` or `projection: 'perspective'` to select a mode.
Omitting `projection` preserves the current navigable mode (initially perspective).
Wheel and pinch zoom-in stop downward camera movement one workspace unit above
the highest loaded terrain elevation, or above `z = 0` on a flat map. A distant
peak can therefore limit close-ups in lower areas. The perspective near plane
moves inward near this floor; zoom-out, pan, and scripted camera moves are not constrained by it.
Alternatively, load finite datasets and call `fitBounds()` before `draw()`.

```ts
map.setView({ center: { latitude: 40.7831, longitude: -73.9712 }, zoom: 12 });
map.loadCollection('neighborhoods', {
  collection: geographicGeojson,
  sourceCrs: 'EPSG:4326', // GeoJSON order: [longitude, latitude]
});
map.loadTiles('imagery', { source: TILE_SOURCES.esriWorldImagery });
map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });
map.draw();
```

Optional `sourceCrs` accepts a name known to Proj4js, a PROJ string, or WKT. Reprojection
happens in `autk-core` before origin selection and triangulation, without modifying the
input. Geometry, properties, IDs, and Z values are preserved; declared bounds are recomputed.
For additional named input projections, register their definitions once:

```ts
import { registerCrs } from '@urban-toolkit/autk-core';

registerCrs('MY:UTM23S', '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs');
map.loadCollection('roads', { collection: utmRoads, sourceCrs: 'MY:UTM23S', type: 'roads' });
```

Input and target CRSs can both be projected. Not every EPSG definition is bundled; unknown
CRSs and invalid transformations throw before changing the map. This is horizontal vector
reprojection, not vertical-datum conversion, geometry densification, or raster resampling.
Normalized raster collections and prebuilt local-space meshes must already use the workspace
coordinate system. Use `AutkDb` to prepare raster inputs.

The first collection, `setView()`, imagery, or terrain establishes the shared origin;
subsequent layers use that origin. The workspace CRS itself is fixed by the map constructor. Use `setView({ center, zoom })` before loading imagery or streamed terrain on an empty map.

Gallery: `gallery/src/autk-map/map02.html` loads the existing
longitude/latitude Manhattan neighborhood dataset without `AutkDb` or manual reprojection.

#### Save and animate a geographic view

Use `bearing` for the clockwise angle from north and `pitch` for the tilt from straight down.
Both default to zero degrees. Pitch must be at least 0 and less than 90 degrees.

```ts
const saved = map.getView();
await map.flyTo({
  center: { latitude: 40.7061, longitude: -73.9969 },
  zoom: 15, bearing: 30, pitch: 55,
}, { duration: 800 });
if (saved) map.setView(saved);
```

`getView()` returns a `MapView` with the center, zoom, bearing, and pitch. The center is where
the camera points on the plane at `z = 0`, even over terrain. Store the projection separately
if you need to restore it. The result is `null` without an origin or a sized viewport, with
fixed orthographic bounds, or when the camera cannot describe a supported geographic view.

`flyTo()` accepts the same destination as `setView()` and turns through the shorter angle.
It takes 300 ms by default. A duration of zero or a missing starting view makes the change
immediate. A navigation gesture or another view operation interrupts the flight. The promise
resolves on arrival or interruption.

### On-demand rendering

`map.draw()` now renders once and then only when something changes. Camera navigation and
`CameraMotion` animations, resize, layer loads/updates/removals, style setters, highlighting,
picking and terrain updates request frames automatically. Changes made before the next frame
are grouped into one redraw. GPU readbacks can request a follow-up frame, for example to show
a picking highlight or updated terrain bounds. An idle map does not keep scheduling frames.

```ts
map.draw();                         // on demand (default)
map.draw({ onDemand: true });       // explicit on demand
map.draw(30);                       // continuous, 30 fps (existing behavior)
map.draw({ fps: 30 });              // continuous, 30 fps
map.draw({ onDemand: false });      // continuous, 60 fps
```

Calling `draw()` again switches modes. `requestRender()` schedules one on-demand frame and
coalesces repeated requests; it has no effect before rendering starts, in continuous mode,
or after `destroy()`.

Existing subsystem getters remain available; inputs are not defensively copied. Direct
writes to objects or buffers are **not observed**. If you write GPU resources yourself,
call `map.requestRender()` afterward. Direct edits to cached render state or CPU geometry
also require `layer.makeLayerRenderInfoDirty()` or `layer.makeLayerDataDirty()` respectively;
these dirty marks already request a frame for attached layers. `requestRender()` alone does
not upload CPU buffers or refresh cached uniforms. Prefer the update APIs, which handle both
resource updates and redraws.

**Migration:** `draw()` no longer runs continuously. Applications doing unobserved updates
every frame should request rendering explicitly or use `draw({ onDemand: false })`.
Numeric `draw(fps)` calls retain their continuous behavior. No encapsulation migration is
required for existing camera and style methods.

### Generic layer defaults and polygon borders

General-purpose presets use `surface` as the base for muted generic colors: `polygons` are approximately 10% darker, `polylines` 20% darker, and `points` 30% darker; surface, parks, water, roads and buildings keep their existing palettes. Point sprites default to a **radius of 64 local planar units**. Generic polylines default to a **full width of 12 local planar units**, while roads retain their highway-specific widths unless explicitly overridden. These values are centralized in `src/types-layers.ts` and exported as `DEFAULT_POINT_SIZE` and `DEFAULT_LINE_WIDTH`; explicit layer values take precedence.

Sizes belong to each layer's render state, not its geometry. Set or update them after loading:

```ts
map.loadCollection('points', { collection: pointsGeojson, type: 'points' });
map.updateRenderInfo('points', {
  renderInfo: { pointSize: 120 },
});

map.loadCollection('lines', { collection: linesGeojson, type: 'polylines' });
map.updateRenderInfo('lines', {
  renderInfo: { polylinesWidth: 12 },
});
```

Point and line sizes are coordinate-space values, **not screen pixels**. Only camera transforms determine their apparent size; points no longer receive an additional zoom multiplier. Values must be finite positive float32 numbers. Invalid values log a warning and preserve the previous setting; other valid fields in the same patch are still applied.

Polyline/road layers loaded from collections use width-independent centerlines expanded by the vertex shader, with butt caps and miter joins limited to four half-widths (bevel fallback at acute turns). Updating width does not buffer polygons, retriangulate, or reupload geometry. Visual and picking passes share the same expansion. Theme values, feature IDs, highlight and skip state are preserved. Terrain mode uses the same layers in its overlay pass. Prebuilt triangle meshes loaded via `loadMesh()` retain their geometry and cannot be resized by `polylinesWidth`.

**Migration from 4.0.0:** replace `loadConfig.polylinesWidth` with `updateRenderInfo(id, { renderInfo: { polylinesWidth } })`. The global `TriangulatorPoints.setPointSize()` / `getPointSize()` APIs and `LayerData.pointSize` have been removed; use `LayerRenderInfo.pointSize`. The extra point zoom multiplier has also been removed, so point appearance changes at some zoom levels. These are breaking API/rendering changes.

Generic polygon outlines are visible by default. Toggle their separate border pass at runtime without reloading the layer or hiding its fill:

```ts
map.updateRenderInfo('table_osm_playgrounds_polygons', { showBorders: false });
// Later, show the same borders again:
map.updateRenderInfo('table_osm_playgrounds_polygons', { showBorders: true });
```

The nested form `{ renderInfo: { showBorders: false } }` also works. Border geometry remains synchronized while hidden; the setting does not generate borders for layers that have none. The gallery's typed OSM tag-set polygons start with `showBorders: false`.

A selected or hovered area is as see-through as its layer, at half strength at least, so the photo under it stays visible and a faint layer still lights up. Selected and hovered lines, points and buildings are always opaque.

### Map style presets and attribution

The built-in presets are `apple`, `default`, `light`, `google`, `osm`, and `dark`.
The retired `poster` preset falls back to `apple`; use `setCustomStyle()` for a custom palette.

Every `autk-map` canvas includes a bottom-left credit strip, even with `showUi: false`. The “Made with Autark”
link opens `https://www.autarkjs.org` alongside credits for visible tile imagery. All credit
links share the same typography and styling, and wrap on narrow maps. Legends stay at the
bottom right, moving above the credits when needed to avoid overlap. The strip follows
canvas resizing and is removed by `destroy()`; only the strip intercepts pointer events.

### Tile basemaps

`loadTiles` draws imagery or [numeric raster tiles](#numeric-raster-tiles) below other layers, fetching them as the camera moves.

```ts
import { AutkMap, TILE_SOURCES } from '@urban-toolkit/autk-map';

map.setView({ center: { latitude: 40.7831, longitude: -73.9712 }, zoom: 12 });
map.loadTiles('imagery', { source: TILE_SOURCES.esriWorldImagery });
```

* **Sources.** Presets are `esriWorldImagery`, `esriWorldLightGray`, `openStreetMap`, `osmLight`, and `osmDark`. Use `esriWorldLightGray` for the Esri World Light Gray Canvas basemap, which supplies tiles up to zoom 16. The OSM themes use the standard OSM raster endpoint and apply muted colors on the client. `osmLight` has a pale background and `osmDark` reverses luminance onto a dark background. Roads and labels baked into the images remain; this does not add vector tile styling. Custom raster sources can also set `theme: 'light' | 'dark' | 'original'`. Colors are processed once when a tile is loaded and cached with the texture; overlays and other render pipelines are unchanged. Anything else works through a URL template with `{z}`, `{x}`, `{y}`, optional `{s}` (with `subdomains`) and `{reverseY}` for TMS-style servers. For images requested by their bounds, see [WMS servers and ArcGIS image services](#wms-servers-and-arcgis-image-services). `attribution` is required and is shown beside the Autark link at the bottom left of the map. It is a string, a `{ text, url }` entry that links to the provider's page, or a list of either; links must be `http(s)` URLs. The OpenStreetMap-based presets link to `openstreetmap.org/copyright`.
* **Provider terms.** Presets are conveniences, not licences. OpenStreetMap's public servers forbid heavy use and bulk downloading; use your own server or a commercial provider in production. Esri imagery needs its attribution to stay visible.
* **Coordinate system.** The constructor's `crs` is the workspace coordinate system, defaulting to `'EPSG:3395'` as in `AutkDb`. Any horizontal CRS understood by Proj4js can be supplied as a name, PROJ string, or WKT definition. Tile addresses use the Web Mercator grid. A two-dimensional mesh maps each tile to the workspace and samples the image in its source CRS. Unknown definitions are rejected before creating a layer; choose a projection and view within their valid geographic domain.
* **Order and origin.** By default, tile layers sit under other layers, so a `surface` layer would cover them. An explicit geographic `center` initializes tile-only maps; otherwise the first data layer establishes the origin. `zoom` requires a center and defaults to 12. Centers are WGS84 coordinates regardless of the output CRS.
* **Loading.** At most 8 requests run at once; tiles that leave the view are cancelled, the soft cache limit is 256 tiles (`maxCachedTiles`), and the browser HTTP cache applies as usual. While a tile loads, the nearest loaded ancestor is drawn in its place. Tiles that fail for a transient reason are retried by the layer itself after a delay that doubles with each failure, up to a minute, for as long as they are in view; a definitive error such as 404 is not retried.
* **Sharpness.** The zoom is chosen so a tile pixel is about one screen pixel, counted in device pixels. `zoomBias: 1` gives sharper tiles with roughly four times the requests; `maxTiles` (64) caps selected tiles; ancestor preloads add requests: the zoom drops to fit, and if the source's lowest zoom still needs more, only the tiles nearest the view centre are used.
* **Hiding.** Hiding a tile layer (`updateRenderInfo(id, { isSkip: true })`) cancels its queued, in-flight and retrying requests and keeps the textures already loaded, so showing it again draws at once and loads only what is missing.
* **Statistics.** `map.getTileStats(id)` returns a read-only snapshot: the zoom (and the zoom the view wanted, when the tile cap lowered it), how many selected tiles are drawn with their own image, with an ancestor's or not at all, the request queue, cached textures with an estimated size in bytes, and cumulative counts of requests (retries included, not network transfers), cache reuses and pressure evictions. `idle` turns true once nothing is left to load and a frame has drawn the last tiles, so a picture taken then holds them. `map.renderStats` gives the number of frames rendered, the CPU time of the last frame and the average, and the frame rate while rendering. Time is CPU time around preparing and submitting a frame, not GPU time, and the rate is 0 while the map is idle. Reading either does not trigger rendering, so a page can poll them on a timer; a frame count that stops increasing means the map is idle.
* **Limits.** Camera fitting retains automatic far-plane expansion; planet-scale views remain outside the tile feature's scope. Tiles beyond 20 camera heights from the ground point under the camera are not requested, so a nearly level camera shows imagery only up to that distance.

#### WMS servers and ArcGIS image services

Use `wms`, `arcgisImage` or `arcgisMap` to build a `TileSource`. Pick a service that allows browser requests from your site (CORS). Supply the service URL, its required attribution and, for WMS, the layer names advertised by `GetCapabilities`. The following examples use illustrative endpoints.

```ts
import { wms, arcgisImage, arcgisMap } from '@urban-toolkit/autk-map';

map.loadTiles('orthophotos', {
    source: wms({
        url: 'https://gis.example.org/wms',
        layers: ['orthophotos'],
        attribution: '© Example City',
    }),
});

map.loadTiles('satellite', {
    source: arcgisImage({
        url: 'https://gis.example.org/arcgis/rest/services/Photo/ImageServer',
        attribution: '© Example City',
        tileSize: 512,
    }),
});

map.loadTiles('zoning', {
    source: arcgisMap({
        url: 'https://gis.example.org/arcgis/rest/services/Zoning/MapServer',
        attribution: '© Example City',
    }),
    opacity: 0.6,
});
```

All three functions request 256 × 256 images in EPSG:3857 by default. Use `tileSize`, `minZoom`, `maxZoom` and `theme` on the source. Put provider parameters in the URL. The factory preserves those parameters and replaces the ones it manages. ArcGIS endpoints can include the final `/exportImage` or `/export`. MapServer uses square Web Mercator bounds. ImageServer sets `adjustAspectRatio=false` to preserve the requested extent.

**Image projection.** For WMS and ImageServer, set `crs` to an EPSG code the service can return. Map keeps the XYZ grid, samples the projected footprint and maps each mesh vertex into the returned image, including when a parent tile is temporarily visible. The workspace CRS is independent. Use local projections only within their geographic domain and choose a suitable `minZoom`. As with the workspace mesh, curved edges are approximated by sampling.

```ts
import { registerCrs } from '@urban-toolkit/autk-core';

registerCrs('EPSG:31983', '+proj=utm +zone=23 +south +ellps=GRS80 +units=m +no_defs');
const localPhoto = wms({
    url: 'https://gis.example.org/wms',
    layers: ['orthophotos'],
    crs: 'EPSG:31983',
    minZoom: 12,
    attribution: '© Example City',
});
map.loadTiles('local-photo', { source: localPhoto });
```

**WMS options.** The defaults are `version: '1.3.0'`, `format: 'image/png'` and `transparent: true`. Pass one entry in `styles` per layer, using an empty string for its default. WMS 1.3.0 uses `CRS` and defaults to latitude first for geographic coordinates such as EPSG:4326, and x first for projected coordinates. Set `bboxOrder: 'yx'` or `'xy'` if the published axes require a different order. WMS 1.1.1 uses `SRS` and x/y order.

**Custom templates.** Use `{bbox-epsg-3857}` for west, south, east and north in Web Mercator meters. For a configurable image CRS use `{crs}` and `{bbox}` with the source's `crs` and optional `bboxOrder` (default `'xy'`). Either box can stand alone or accompany XYZ, TMS and subdomain placeholders. Match the request dimensions to `tileSize`. Encode JSON query values and keep placeholder braces literal.

```ts
map.loadTiles('photo', {
    source: {
        urlTemplate: 'https://gis.example.org/image?crs={crs}&bbox={bbox}&width=256&height=256',
        crs: 'EPSG:3395',
        attribution: '© Example City',
    },
});
```

An undecodable response, including a service error returned with status 200, counts as a missing tile. Elevation templates can use `{bbox-epsg-3857}`. They require lossless, unblended Terrarium or Mapbox terrain-RGB pixels in EPSG:3857 at the exact tile size.

#### Esri Open Basemaps

Use `esriOpenBasemap(style, token)` for `navigation`, `navigation-dark`, `light-gray`, or `dark-gray`. The `ESRI_OPEN_BASEMAP_STYLES` export lists all four style names. These presets use 512 px raster tiles and include provider attribution. Supply a browser-restricted API key or a short-lived token with permission for ArcGIS Static Basemap Tiles. [Esri Open Basemap tile catalog](https://developers.arcgis.com/documentation/mapping-and-location-services/mapping/basemaps/open-styles-tiles/)

```ts
import { esriOpenBasemap } from '@urban-toolkit/autk-map';

map.loadTiles('basemap', {
    source: esriOpenBasemap('navigation-dark', arcgisToken),
});
```

The existing `TILE_SOURCES.esriWorldLightGray` preset uses the legacy World Light Gray Canvas service. Esri lists that service for retirement in December 2029. [Esri retirement schedule](https://www.esri.com/arcgis-blog/products/arcgis-living-atlas/announcements/sunsetting-legacy-basemaps#retiring-december-2029)

### Numeric raster tiles

[MAP16](../gallery/src/autk-map/map16.ts) compares the blue, green, red and near-infrared bands
of a [Sentinel-2 scene over Manhattan](https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/S2A_18TWL_20240903_0_L2A).
The [preparation script](../gallery/scripts/prepare-manhattan-sentinel.py) keeps the 10 m grid and stored digital numbers.
Use `setLayerOrder` to put the image above the streets, parks and water, then
`updateRenderInfo(id, { opacity: 0.5 })` to blend it with those layers. Reading a pixel
with `source.identify` returns the same four values at any opacity.

For a large remote grid, use a north-up Cloud Optimized GeoTIFF (COG) with overviews. The server
must support HTTP byte ranges and allow cross-origin reads when the page and file have different origins.
Map loads `geotiff` on first use in the ES build. The UMD bundle includes the reader.

```ts
import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { createCogTileSource } from '@urban-toolkit/autk-map';

const source = await createCogTileSource({
    url: '/data/flood-depth.tif', attribution: 'Flood model', bands: [2, 5],
});
map.setView({ center: { longitude: -73.97, latitude: 40.72 }, zoom: 12 });
map.loadTiles('flood', { source, maxCacheBytes: 128 * 1024 * 1024 });
map.updateColorMap('flood', { colorMap: {
    interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
    domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 5] },
} });
map.updateRenderInfo('flood', { isColorMap: true });
map.draw();
map.updateRasterBand('flood', { band: 1 }); // Second output band, file band 5.
const depths = await source.identify(-73.97, 40.72); // File bands 2 and 5, in that order.
```

Band numbers start at zero. The first output band is selected initially. The layer stays transparent
until you set colors. A continuous `USER` domain keeps the legend and colors stable across views.
Computing a global range or percentiles requires statistics for the whole file. The shader approximates
the shared scale with up to 32 linearly interpolated stops, including the diverging reference.

For explicit values, steps, or per-stop opacity, pass `colorStyle` to `loadTiles()` or call
`setRasterColorStyle()`. This switches off the shared legend. Call `updateColorMap()` to restore a
shared scale. Switching a band or palette only updates a small GPU buffer for tiles already loaded.

```ts
map.setRasterColorStyle('flood', {
    band: 0, interpolation: 'step',
    stops: [
        { value: 0, color: { r: 198, g: 227, b: 247, alpha: 0.4 } },
        { value: 2, color: { r: 11, g: 37, b: 96, alpha: 1 } },
    ],
});
```

- **Samples.** Map uses the nearest pixel of an appropriate overview on the Web Mercator tile grid.
  Missing values are transparent. `identify(longitude, latitude, signal?)` reads the full-resolution
  pixel even without a map, returning one value per selected band, `null` for missing cells, or
  `null` for a point outside the file. Values exclude GDAL scale and offset. Use `crs` to override
  missing or incorrect file metadata. Register additional projections through Core.
- **Memory.** A 256 × 256 Float32 tile costs 256 KiB per selected band. All bands are selected by
  default. Select a subset with `bands` when possible. The per-layer `maxCacheBytes` limit defaults
  to 256 MiB of raw numeric textures, including parent tiles. It excludes decoding, staging, driver
  overhead, and other layers. Map reserves space for visible tiles first and reduces detail when
  necessary. With 49 bands the default budget holds 20 full tiles. `maxCachedTiles` remains a soft
  count limit. Check `getTileStats(id)` for texture bytes, truncation, requests, and missing tiles.
- **Other sources.** A `BandTileSource` declares attribution, a positive `bandCount`, and a square
  `tileSize` (default 256). Implement `loadBands(tile, signal)` to return that many Float32 arrays
  in row-major order from the northwest corner, or `null` outside coverage. Stop work on cancellation.
  File and device limits are checked before requesting textures. An invalid band selection throws
  and leaves the previous style in place.

### Selecting tiles

Try [MAP17](../gallery/src/autk-map/map17.html) with imagery or
[MAP18](../gallery/src/autk-map/map18.html) with a local GeoTIFF. Both use the
Web Mercator XYZ grid, including when a service supplies an image in another CRS.

```ts
map.loadTiles('imagery', { source: TILE_SOURCES.esriWorldImagery, pickZoom: 17 });
map.updateRenderInfo('imagery', { isClick: true, isHover: true });

map.events.on(MapEvent.CLICK, event => {
  if (event.kind !== 'tile' || event.layerId !== 'imagery') return;
  const { selection, hit } = event;
  console.log(selection.size, hit, hit && selection.has(hit));
  const saved = { zoom: selection.zoom, blocks: [...selection.blocks()] };
  localStorage.setItem('imagery-selection', JSON.stringify(saved));
});

map.setSelection('imagery', [{ z: 17, x: 38582, y: 49211 }]);
map.setHover('imagery', []);
```

- **Resolution.** `pickZoom` defaults to the source maximum and accepts integers from 0 to 30.
  If the view draws a zoom-15 tile and `pickZoom` is 17, a click selects its 16 descendants.
  Clicking a partial block completes it. Clicking a full block removes it. At zoom 19 a click
  selects its zoom-17 ancestor. A miss clears the selection. Hover previews the affected area.
- **Data independence.** A pick follows the grid the map chose for the frame, including
  pending tiles, cached parent images and NoData pixels. Selections survive navigation,
  eviction, palette and band changes. Read actual pixel values with `source.identify()`.
- **Snapshots.** A `TileSelection` is immutable. Use `size` to count, `has(tile)` for membership
  at `zoom`, `blocks()` for maximal selected regions and `tiles()` to iterate individual addresses
  lazily. A coarse block covers every descendant at the selection zoom. From far away the
  renderer simplifies outlines without changing the selection.
- **Reuse.** Pass a snapshot directly to `map.setSelection` or `map.setHover` on a layer with
  the same `pickZoom`. To restore saved data, load the layer at the saved zoom and pass
  `saved.blocks`. Use `[]` to clear. Mixing feature IDs with tile addresses, supplying an
  invalid address or a finer block, or forwarding a snapshot at another zoom leaves state unchanged.
- **Limits.** Each selection or hover holds at most 1,048,576 tiles. Oversized requests
  leave the previous selection intact. Hover skips blocks that cannot be selected.
  Tile picking and marks require a flat map, which can be tilted. Loading terrain disables
  tile interaction and clears tile highlights. Reenable picking after removing terrain.
  Feature tooltips apply to vector data.

### Render sizing verification

- Interactive example: `gallery/src/autk-map/render-sizing.html` (point/line sliders and picking).
- CPU and GPU-boundary mocks: `npm test -- autk-core/test/vitest/node/unit/polyline-builder.test.ts autk-map/test/vitest/node/unit/render-sizing.test.ts autk-map/test/vitest/node/unit/polyline-pipeline.test.ts`.
- After `make build`, run `npm run test:webgpu -- autk-map/ render-sizing` from the repository root to check dynamic sizes, road defaults, picking and numerical join expansion in Chrome. Use `npm run test:webgpu -- autk-map/ picking-overlap` to verify that hidden geometry never obscures the feature behind it.

The new line path removes CPU polygon buffering/triangulation, but carries additional adjacency/topology data for GPU expansion. Lower CPU preparation time does not imply lower buffer memory or faster rendering for every dataset.

### API summary

* `new AutkMap(canvas)`: Creates a map controller bound to an HTML canvas.
* `init()`: Initializes WebGPU resources, event handlers, the camera, and UI controls.
* `camera`, `renderer`, `layerManager`, `canvas`, `ui`: Expose core map subsystems.
* `events`: Typed event bus for interactions such as clicking and hovering.
* `activeClickLayer`: Returns the layer currently configured for clicking.
* `loadCollection(id, params)`: Loads a GeoJSON or raster-derived collection as a map layer.
* `loadMesh(id, params)` loads prebuilt geometry. For feature interactions, give every component its owner's `autkId`. Components of a multipart feature share an ID. A mesh without IDs supports only component operations and emits no feature picks.
* [`setView(view)`, `getView()`, and `flyTo(view, { duration })`](#save-and-animate-a-geographic-view) set, read, or animate the geographic view.
* `loadTiles(id, params)` loads imagery from a URL template or preset, or numeric bands from a tile source.
* [`updateRasterBand(id, { band })` and `setRasterColorStyle(id, style)`](#numeric-raster-tiles) change the displayed band or stops without reloading cached tiles.
* `getTileStats(id)`, `renderStats`: Read-only statistics of a tile layer and of rendered frames; neither triggers rendering.
* `updateThematic(id, params)`: Updates layer values from a GeoJSON property path.
* `updateRaster(id, params)`: Updates raster values and optional opacity transfer functions, or the three bands of an RGB image.
* `updateColorMap(id, params)`: Patches the layer colormap configuration.
* `updateRenderInfo(id, params, options?)`: Updates render state such as point radius, polyline width, visibility, opacity, clicking, hovering, and colormap activation. One layer takes the clicks at a time, and a layer that gives them up loses its selection. Pass `{ keepSelection: true }` to leave it lit: `map.updateRenderInfo('roads', { isClick: true }, { keepSelection: true })`.
* `removeLayer(id)`: Removes a layer from the map.
* `getFeatureIds(id)` lists the layer’s session IDs, including records without drawable geometry.
* `updateThematic(id, { collection, property })` matches by `autkId`. Preserve IDs on every row when reordering or enriching data. A source `feature.id` cannot override session identity. Every rendered feature needs a matching value row. A polygon load shares validation across the fill, border and initial style. Each subsequent update checks the supplied collection again.
* `setSelection(id, selection)`: Replaces the highlighted vector features by session ID, or the selected tiles by XYZ block or snapshot. Pass `[]` to clear them. Programmatic highlights remain visible even when the layer does not receive pointer clicks (`isClick: false`), without changing the active picking layer.
* `setHover(id, selection)`: Highlights every listed session ID or tile block as hovered and emits `MapEvent.HOVER`, without changing `setSelection`. Pass `[]` to clear.
* `setLayerOrder(ids)`, `getLayerOrder()`: Set the 2D stacking order and read the visible 2D layer IDs, bottom first.
* `setSkipped(id, selection)`: Replaces the hidden features of a vector layer by session ID, including point layers. Hidden components cannot be picked. Pass the full set of IDs to hide, not just the IDs that changed. Pass `[]` to show all components. Repeating a call does not toggle visibility. For raw meshes, use `setComponentSelection()` and `setSkippedComponents()` with component numbers.
* `draw(options?)`: Starts on-demand rendering by default; a numeric FPS or `{ onDemand: false }` starts a continuous loop.
* `fitBounds(bounds?, options?)`: Moves the camera, looking straight down, so a rectangle (by default the first loaded collection) fits the viewport. Pass `{ height }` (in workspace units, default `0`) to fit the rectangle at that elevation above ground—for example, the tallest roof of a buildings layer—while keeping the camera target on the ground. A flat map otherwise starts at a fixed height over the middle of the first layer. Opt-in: loading layers does not call it.
* `requestRender()`: Requests one on-demand frame after an unobserved change; does not mark CPU buffers or cached uniforms dirty.
* `screenToLonLat(px, py)`, `lonLatToScreen(lon, lat)`: Convert between canvas pixels and longitude and latitude on the ground plane (elevation 0). `screenToLonLat` returns `null` above the horizon of a tilted view.
* `showUi: { selection: true, selectionFlow: true }` enables the native selection toolbar. Supply `MapOptions.selectionDrawing` handlers to route completed shape or arrow gestures into an application query model. Register the resulting objects with `addNamedSelection()` so native editing and rendering use the same selections. `undoNamedSelection()` updates the active selection and removes flows attached to a removed region.
* [`setLens(bounds)`, `lens`](#look-at-another-layer-through-a-lens): Put a rectangle on the ground that people drag and that the layers marked `isLens` are drawn in, or take it away with `null`, and read where it is. Dragging it emits `MapEvent.LENS`.
* `new RegionDrawer(map, host, options?)`: A tool that draws polygons, rectangles, and arrows on the map and emits them in longitude and latitude (`region`, `arrow` events). Vertices stay on the ground while the map zooms, and clicks above the horizon are ignored. `setTool('none')` gives the pointer back to the map; `destroy()` removes the tool and its outlines.
* `destroy()`: Releases event handlers and GPU resources.

Categorical legends use a compact horizontal swatch bar when all labels fit their slots, and switch to a scrollable single-column list with wrapping labels when names are long or numerous. Continuous legends retain their horizontal color ramp and expand automatically for multi-line titles without scrollbars. Layer-menu legend buttons select one thematic
layer at a time; clicking the selected button switches thematic coloring off. Only
the selected layer uses its color map and displays a legend; other layers use their
base colors. Explicit legend choices survive data refreshes and picking changes.

### Sharing thematic colors

`MapEvent.STYLE_CHANGE` carries `{ layerId, changes }`. The application chooses which views follow a layer. Core defines `StyleChange`, and Map and Plot each work independently.

| Map operation | Contents of `changes` |
| --- | --- |
| `updateThematic` on a color-mapped vector layer | `colorAttribute` when the active field changes. For example, `properties.compute.score` becomes `compute.score`. |
| Toggle `isColorMap` through the layer menu or `updateRenderInfo` | `colorAttribute: null` when a field is turned off, or the retained field when it is reenabled. |
| `updateColorMap` | `colorMap` with the complete applied palette and domain policy, including retained settings. |

Loading a field while coloring is disabled stores the binding until the layer is enabled. Refreshing values for the same field does not emit a field change. Only paths under `properties.` are portable to chart rows. A direct `updateRenderInfo` with a colormap also reports its configuration.

For a two-way example, see [linking an axis color](../autk-plot/README.md#linking-an-axis-color-to-another-view). [Urbane](../usecases/src/urbane/src/app.ts) also connects a dropdown and scopes changes to the active level.

## Layer order and elevation

By default, tiles draw first, then surface, parks, water, and roads, then any other 2D layers in load order. Use `setLayerOrder(ids)` to change the stack without reloading:

```ts
map.setLayerOrder(['surface', 'heatmap', 'roads']); // bottom to top
console.log(map.getLayerOrder()); // visible 2D layer IDs, bottom to top
map.setLayerOrder([]); // restore the default order
```

The list can be partial. Listed layers follow the requested order; unlisted layers keep their relative order. The map chooses the result that reverses the fewest layer pairs compared with the default order. If several stacks tie, it keeps the listed layers as low as possible. An ID that is not yet loaded takes its place when it loads. For example, `setLayerOrder(['stops', 'surface'])` changes `surface → roads → heatmap → stops` to `stops → surface → roads → heatmap`.

Buildings render separately in 3D, so listing them in `setLayerOrder` has no effect. `getLayerOrder()` excludes buildings and hidden layers. **Migration:** `LayerInfo.zIndex` was removed. Use `getLayerOrder()` to inspect the visible 2D stack and `setLayerOrder()` to change it.

Polygons, borders, rasters, points, and polylines use a common ground plane and blend in layer order; each
polygon fill is followed by its border before the next layer is drawn. Adding
or reordering layers does not raise geometry or change its apparent size.

Buildings retain their actual geometry heights and depth testing, and their
shared SSAO result is composited over the 2D map. In terrain mode, ordered 2D
layers are draped through the terrain overlay, and buildings retain terrain
occlusion. Tiled imagery stays visible on the flat map beyond the terrain mesh,
whether elevation comes from a fixed raster or streamed tiles. The flat and draped views share the tile
cache and use the usual tile selection limit for each view. Picking uses the
same positions as visible geometry and continues to target the active pick-enabled layer.
Tiles cannot be selected in terrain mode.

Run the rendering regression in a WebGPU-enabled Chrome installation:

```sh
npm run test:webgpu -- render-order.webgpu.ts
```

## Raster layers

A raster layer draws one band of a GeoTIFF-derived collection through the layer color map. The collection comes from `AutkDb.getLayer()` (or `getRaster()`) after `loadGeoTiff()`.

```ts
map.loadCollection('elevation', { collection, type: 'raster', property: 'band_1' });
```

Map takes a snapshot of the scalar band and its category names on `loadCollection()` or `updateRaster()`.
You can reuse the input buffer immediately. Call `updateRaster()` again to display new values.
Changing the palette before drawing reuses the snapshot. Map computes the pixels on the first
RGBA read and caches them until the next band or palette change. Numeric bands with up to
65,536 distinct values reuse colors for repeated samples. Percentiles still count every valid cell.

Use the same `updateColorMap()` configuration for scalar rasters and vector thematic layers. A categorical interpolator maps values by their position in the domain, not by their numeric magnitude. Specify an ordered `USER` domain to keep colors stable across layers and data updates:

```ts
map.updateColorMap('land-cover', { colorMap: {
    type: 'categorical',
    domainSpec: { type: ColorMapDomainStrategy.USER, params: [10, 20, 30] },
    colors: ['#377eb8', '#4daf4a', '#e41a1c'],
} });
```

Without an explicit domain, categories follow first-seen order. Set a vector layer's domain before calling `updateThematic()`; palette-only updates do not require reloading the data. If the palette is short, the remaining categories reuse its last color and still appear in the legend. Categorical raster cells use nearest-neighbor sampling. NoData and values outside the domain are transparent; known cells use layer opacity rather than a numeric transfer function. Continuous scalar rasters retain their existing opacity transfer functions and smoothing.

Custom palettes use `colors` with an explicit `type`, not a named `interpolator`. Use `type: 'sequential'` for two or more evenly spaced ramp stops, or `type: 'diverging'` for three stops at the low value, reference value, and high value. For an explicit asymmetric diverging domain, pass `[low, reference, high]` as the `USER` domain. Named scales continue to use `interpolator` instead of `type` and `colors`.

For an RGB GeoTIFF whose original pixel colors represent classes, load the three RGB bands as usual and call `updateColorMap()` with a custom categorical palette. The first call requires a `USER` domain of names and one distinct source color per name. It decodes the original RGB values, not the stretched display colors. Unmatched pixels become transparent with a warning; if no pixels match, the layer stays RGB and the call throws. Later palette updates recolor the decoded classes without decoding again. Use `resampleMethod: 'nearest'` when loading a color-coded GeoTIFF to preserve exact colors if it is downsized. This map-side conversion does not change the database raster; use `loadGeoTiff({ categoricalRgb: palette, ... })` instead if you need to query the classes in `autk-db`.

A raster alone is enough to start a map: its declared `bbox` establishes the map origin. Call `map.fitBounds()` after loading to frame it; loading does not move the camera automatically. No vector layer has to be loaded first.

Satellite and aerial imagery has red, green and blue bands that should be shown as they are. Pass the three band paths to draw a true-color image; the color map and transfer function do not apply.

```ts
map.loadCollection('imagery', {
    collection,
    type: 'raster',
    property: ['band_1', 'band_2', 'band_3'],
    // Optional: band values mapped to 0 and 255.
    loadConfig: { rgbRange: [0, 3000] },
});

// Later, with different bands or range:
map.updateRaster('imagery', { collection, property: ['band_4', 'band_3', 'band_2'], rgbRange: [0, 3000] });
```

Values in 0 to 255 are shown unchanged. Other data, such as reflectance up to 10000, is stretched using the smallest and largest channel values of complete, finite RGB pixels unless `rgbRange` is given. A pixel with a nonfinite value in any band stays transparent and does not affect that range. Normalized floating-point imagery in 0 to 1 needs `rgbRange: [0, 1]`; it cannot be distinguished reliably from dark byte imagery. Explicit ranges must have two finite endpoints with min <= max and a finite span.

**Transparency.** Supply the original colors. Map premultiplies RGB by pixel alpha when uploading tile and raster textures, before the GPU filters neighboring pixels. This keeps transparent image boundaries and NoData cells from darkening adjacent colors. Layer opacity scales the filtered result once. A pixel at 50% alpha on a layer at 50% opacity contributes 25% of its original color.

Each band must contain exactly `rasterResX * rasterResY` samples for the existing layer. Missing bands, mismatched dimensions, and invalid ranges log a warning and leave the image and display mode unchanged. Updates keep the existing grid and geometry; remove and reload a layer to change its dimensions or extent.

Switching to RGB suppresses the scalar domain, legend, and palette control. RGB imagery ignores transfer functions and colormap updates, except for an explicit custom categorical palette that requests decoding. Switching back to one band restores the previous scalar legend preference, recomputes its domain, and uses the stored scalar colormap and transfer function. Layer opacity works in both modes.

`loadGeoTiff()` limits a raster to one million cells by default and logs a warning when it resamples a larger image; raise `maxRasterCells` to keep more detail.
After building, run `npm run test:webgpu -- raster-rgb.webgpu.ts` from the repository root to verify RGB rendering and legend behavior.

## Terrain and optional imagery

```ts
import { TERRAIN_TILE_SOURCES } from '@urban-toolkit/autk-map';

// Existing vector layers already define the origin and view.
map.loadTerrain({
    source: TERRAIN_TILE_SOURCES.awsTerrarium,
    // CRS and camera are inherited from the map.
    levels: 6,
    windowSize: 512,
    composeBudgetMs: 4,
    overlaySize: 2048,
});
map.getTerrainTileStats();
map.resetTerrainTileTiming();
map.removeTerrain();
```

An existing map needs no center or zoom. For a standalone terrain map, supply the initial view:

```ts
map.setView({ center: { latitude: -22.96, longitude: -43.2075 }, zoom: 14 });
map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });
// Optional: add imagery without changing terrain or the camera.
map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });
```

Terrain without imagery uses the shaded map surface color. Imagery can be hidden or removed independently; `removeTerrain()` preserves imagery, data, and the camera. Calling `loadTerrain()` again replaces elevation after successful setup.

Normalized raster elevation uses the same API:

```ts
map.loadTerrain({ source: { collection: elevation, property: 'band_1' } });
```

The raster is already in the workspace CRS and can initialize an empty map from its bounds. Tile source descriptors need no additional `type` argument. Use `removeTerrain()` to return to flat rendering.

The shared workspace CRS defaults to the same EPSG:3395 constant as AutkDb. For normalized data from a custom workspace, construct the map with `new AutkMap(canvas, { crs: 'EPSG:3857' })`. This constructor option is the only way to choose the map CRS: imagery, terrain, and data inherit it, and no load call can change it. GeoJSON does not reliably carry workspace CRS metadata, so a custom database CRS must be declared on the map. Explicit center/zoom repositions the camera without changing an existing origin. Terrain zoom uses a 256-pixel Web Mercator reference independent of DEM tile resolution.

Elevation supports Terrarium and Mapbox terrain-RGB encodings in projected Proj4js workspaces with linear units. General projections use two-dimensional terrain sampling; Mercator retains its scalar fast paths. Geographic/angular workspaces cannot display terrain. Terrain clipmaps sample the local projection footprint and retain bounded request budgets; views with excessive projection distortion require smaller windows or fewer levels. Imagery and ordered 2D layers render into the terrain overlay; buildings and picking sample the same height source. Flat maps retain their existing high-DPI tile selection, while terrain selection uses the actual overlay viewport.

Elevation validation is enabled by default for every region, independently of imagery. It uses physical sample spacing, robust local variation, coherent-feature checks, and validated coarser references before replacing isolated spikes or pits. Negative elevations are retained. Unconfirmed features are not automatically flattened. Tile boundaries share neighboring samples; raster terrain uses the same spatial rules with conservative local repair.

```ts
map.loadTerrain({
    source: TERRAIN_TILE_SOURCES.awsTerrarium,
    validation: { minDeviation: 100, maxSlope: 8, madMultiplier: 8 },
});
map.getTerrainValidationStats(); // checked, rejected, corrected, unresolved
// Use validation: false to preserve raw source heights.
```

Validation requests parent references even when only one terrain level is rendered. It uses the existing composition row budget and records its live typed-array storage as `memory.validationScratch`. Diagnostics are per published window and can count overlapping source samples. Broad errors shared across scales cannot reliably be detected without an independent source.

`overlaySize` accepts integer edges from 64 to 4096 and defaults to 2048 for streamed terrain. Existing GeoTIFF terrain retains its previous 4096 target and device-limit clamping. At 4× MSAA the streamed default overlay is approximately 190 MB, compared with approximately 760 MB at 4096. This excludes height data, canvas, building, and depth resources. A frame draws only as many of these pixels as the canvas can show, so borders and thin lines keep the width they have on a flat map, and imagery loads at the detail of the canvas. In a tilted view, lines thinner than a pixel fade with distance.

Terrain options are validated before starting requests. The requested windows may need at most 4096 tiles. `idle` means no requests, retries, or composition remain; `complete` separately indicates height coverage, and `failedTiles` reports current request failures. A scene can be idle with partial coverage instead of loading forever. Missing elevation uses coarser data where available and zero otherwise.

`composeBudgetMs` is checked between four-row batches, including initial sampling. Published windows remain intact until a replacement finishes; camera movement cancels obsolete scratch grids. A batch, GPU submission, or other frame work can still exceed the requested time, so this is not a frame-time guarantee. Diagnostics include scratch-window memory and retained tile snapshots. Provider terms, data resolution, vertical datums, and available GPU memory still apply. See [the terrain gallery](../gallery/src/autk-map/map12.html).

## Picking 3D layers

Clicks and taps follow the visible building surfaces on flat maps and terrain. If another 3D layer covers the pickable building, the pick misses. When roofs share the same depth, the scene's drawing order determines which roof is visible.

## Touch navigation and drawing

A tap can select a feature with `pickOn` set to `'click'`, `'both'` or `'tap-or-double-click'`. A second contact disqualifies the tap. Pinch recognition accumulates approximately 5% relative scale change. A recognized gesture stays active until the contact pair changes. The remaining finger can continue panning without jumping.

- `touchOrbit: 'centroid'` is the default. Move two fingers together to orbit.
- `touchOrbit: 'twist'` turns the map around the fingers after about five degrees of twist, and pitches it after eight CSS pixels of parallel vertical motion. Pinch and twist can combine. The second motion joins after about ten degrees of turn or 10% scale change.
- `touchOrbit: 'off'` keeps pinch zoom without two-finger orbit.

In Delete mode, tap and release on the same region or arrow within 500 ms and 8 CSS pixels. A drag, second contact, tool change or canceled touch leaves the item in place.

With the built-in controls enabled (`showUi: { selection: true }`), place at least three polygon vertices and tap Finish. Cancel exits the drawing tool without removing committed regions. Applications can call `finishSelectionPolygon()` to submit a draft through the existing WGS84 drawing handler. A true return indicates submission. Geometry acceptance still depends on the handler. `cancelSelectionDrawing()` discards a draft and keeps the tool active.

## Documentation

- [User Guide (`autk-map`)](https://autarkjs.org/autk-map/)
- [Examples Gallery](https://autarkjs.org/gallery/)
- [Demo Apps](https://autarkjs.org/demo-apps/)

## License and acknowledgements

Autark is licensed under the [MIT License](https://github.com/urban-toolkit/autark/blob/main/LICENSE). Copyright (c) 2026 Autark.
Third-party dependencies, datasets, imagery, and other third-party assets remain subject to their respective licenses and attribution requirements.

Autark is developed by a team of researchers from UFF, FGV, NYU, and UIC.

<p>
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uff.svg" alt="UFF" height="36">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/fgv.svg" alt="FGV" height="22">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/nyu.svg" alt="NYU" height="38">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uic.svg" alt="UIC" height="36">
</p>

Autark is part of [OSCUR](https://oscur.org/), the Open-Source Cyberinfrastructure for Urban Computing project, supported by the National Science Foundation under Awards [#2411221](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411221), [#2411222](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411222), and [#2411223](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411223), with additional support from CNPq and FAPERJ. Any opinions, findings, and conclusions or recommendations expressed in this material are those of the authors and do not necessarily reflect the views of the National Science Foundation or other funding agencies.

<a href="https://oscur.org/"><img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/oscur-logo-gray.png" alt="OSCUR: Open-Source Cyberinfrastructure for Urban Computing" width="220"></a>
