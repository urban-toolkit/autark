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

## Installation

```bash
npm install @urban-toolkit/autk-map
```

Requires a WebGPU-enabled browser (Chrome/Edge by default). ESM, CommonJS, and browser-script builds are supported.

## Usage

Render a satellite basemap with themed 3D buildings, hover tooltips, and click selection:

```ts
import { AutkMap, MapEvent, TILE_SOURCES } from '@urban-toolkit/autk-map';

const canvas = document.querySelector<HTMLCanvasElement>('#map')!;
const map = new AutkMap(canvas);
await map.init();

// Load a GeoJSON building layer (reprojecting from WGS84 lon/lat)
map.loadCollection('buildings', {
  collection: buildingsGeojson,
  sourceCrs: 'EPSG:4326',
  type: 'buildings',
  property: 'properties.height',
});

// Add a raster tile basemap behind the buildings
map.loadTiles('imagery', { source: TILE_SOURCES.esriWorldImagery });

// Enable thematic color mapping, click selection, and hover tooltips
map.updateRenderInfo('buildings', {
  renderInfo: { isColorMap: true, isClick: true, isHover: true },
});
map.setTooltip('buildings', (id) => `Building #${id}`);

map.events.on(MapEvent.CLICK, ({ layerId, selection }) => {
  console.log(layerId, selection);
});

map.fitBounds();
map.draw();
```

### Use map controls outside the map

`map.controls` is available with or without the standalone UI. Each model exposes `getState()` and `subscribe(listener)`. Read the initial snapshot when mounting, then read again on each notification. The returned function unsubscribes.

```ts
const map = new AutkMap(canvas, { showUi: false })
const { layers, legend, selection } = map.controls
const off = legend.subscribe(() => console.log(legend.getState()?.title))
await map.init()
// After loading a colorable layer named Parks
layers.setVisible('Parks', true)
layers.setInteraction('Parks', true, false) // hover, click
legend.select('Parks')
selection.toggle('rectangle')
off()
```

`layers.setOrder(ids)` uses the map's bottom-first order. `legend.select(null)` clears thematic coloring. Legend snapshots include sampled colors, category labels and normalized tick positions. `selection.undo()` targets the active selection or the last nonempty selection. See the optional [integrated controls](../autk/README.md#compose-map-controls-with-autark-ui) for a ready-made presentation. The standalone build keeps its own controls and requires no UI package.

### Keep a study area visible while drawing

Use `RegionDrawer.setBoundary` to keep a dashed outline and vertex markers while the user draws a replacement. On flat maps, `boundaryPlacement: 'ground'` draws the committed boundary above ground layers and below buildings. The default `'overlay'` draws above the canvas. Terrain maps and live drawing previews always use the overlay. Neither placement intercepts picking while the drawing tool is off.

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

### Place the legend in an inspector

When a scale would cover the map, give the built-in legend a separate container. It follows the active layer and fits the container's width. The default placement is over the lower-right corner of the map.

```ts
const map = new AutkMap(canvas, {
  legendContainer: document.querySelector<HTMLElement>('#legendSlot')!,
});
await map.init();
```

`showUi` still controls whether the legend is enabled. Destroying the map removes its legend and leaves the container in place.

## Picking 3D layers

Visible 3D layers hide what stands behind them. A click on a building in another 3D layer counts as a miss for the pickable layer.

## Touch navigation and drawing

A touch on the map can select a feature when `pickOn` includes clicks. A second contact disqualifies the tap. Pinch recognition accumulates approximately 5% relative scale change. A recognized gesture stays active until the contact pair changes. The remaining finger can continue panning without jumping.

- `touchOrbit: 'centroid'` is the default. Move two fingers together to orbit.
- `touchOrbit: 'twist'` turns the map around the fingers after about five degrees of twist, and pitches it after eight CSS pixels of parallel vertical motion. Pinch and twist can combine: the second motion joins after about ten degrees of turn or 10% scale change.
- `touchOrbit: 'off'` keeps pinch zoom without two-finger orbit.

With `showUi: { selection: true }`, place at least three polygon vertices and tap Finish. Cancel exits the drawing tool without removing committed regions. Applications can call `finishSelectionPolygon()` to submit a draft through the existing WGS84 drawing handler. A true return indicates submission. Geometry acceptance still depends on the handler. `cancelSelectionDrawing()` discards a draft and keeps the tool active.

## Documentation

- [User Guide (`autk-map`)](https://autarkjs.org/autk-map/)
- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-map/REFERENCE.md)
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
