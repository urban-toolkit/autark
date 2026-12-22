<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk</h1>

  <p><strong>Urban visual analytics. All in the browser.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk`** is the umbrella package for **Autark**, re-exporting all toolkit modules from one entry point or individual subpaths (`@urban-toolkit/autk/core`, `/db`, `/compute`, `/map`, `/plot`, `/ui`).

## Installation

```bash
npm install @urban-toolkit/autk
```

ESM, CommonJS, and browser-script builds are supported.

## Usage

Load urban data in DuckDB-Wasm, render 3D buildings with WebGPU, and link a D3 chart in one page:

```ts
import { AutkDb, AutkMap, AutkPlot, MapEvent, PlotEvent } from '@urban-toolkit/autk';

// 1. Load OpenStreetMap buildings in the browser
const db = new AutkDb();
await db.init();
await db.loadOsm({
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: ['buildings'] },
});
const buildings = await db.getLayer('table_osm_buildings');

// 2. Render themed 3D buildings on a WebGPU map
const map = new AutkMap(document.querySelector<HTMLCanvasElement>('#map')!);
await map.init();
map.loadCollection('buildings', { collection: buildings, type: 'buildings', property: 'properties.height' });
map.updateRenderInfo('buildings', { renderInfo: { isColorMap: true, isClick: true } });
map.draw();

// 3. Link a distribution plot to the map selection
const plot = new AutkPlot(document.querySelector<HTMLElement>('#plot')!, {
  type: 'barchart',
  collection: buildings,
  attributes: { axis: ['height', '@transform'] },
  transform: { preset: 'binning-1d', options: { bins: 8 } },
  events: [PlotEvent.CLICK],
});

map.events.on(MapEvent.CLICK, ({ selection }) => plot.setSelection(selection));
plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('buildings', selection));
```

## Modules

- [`@urban-toolkit/autk-core`](https://github.com/urban-toolkit/autark/tree/main/autk-core): Shared runtime, CRS reprojection, camera, geometry, and color utilities.
- [`@urban-toolkit/autk-db`](https://github.com/urban-toolkit/autark/tree/main/autk-db): In-browser DuckDB-Wasm spatial database for OSM, GeoJSON, GeoTIFF, and CSV.
- [`@urban-toolkit/autk-compute`](https://github.com/urban-toolkit/autark/tree/main/autk-compute): WebGPU computation engine for WGSL and render-based spatial analysis.
- [`@urban-toolkit/autk-map`](https://github.com/urban-toolkit/autark/tree/main/autk-map): WebGPU-based 2D, 3D, raster-tile, and terrain map visualization library.
- [`@urban-toolkit/autk-plot`](https://github.com/urban-toolkit/autark/tree/main/autk-plot): D3.js-based plotting library with provenance and linked selections.
- [`@urban-toolkit/autk-ui`](https://github.com/urban-toolkit/autark/tree/main/autk-ui): View state, shareable URLs, linked views, async guards, and opt-in DOM controls.

## Documentation

- [Getting Started](https://autarkjs.org/introduction.html)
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

## Compose map controls with Autark UI

The optional `@urban-toolkit/autk/map-ui` entry connects map control models to standard UI components. Each adapter returns an element and a disposal function. Attach only the controls your application needs.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { AutkMap } from '@urban-toolkit/autk/map'
import { layerPanel, legendPanel, selectionToolbar } from '@urban-toolkit/autk/map-ui'
import { overlay, workspaceLayout } from '@urban-toolkit/autk-ui/dom'

const canvas = document.createElement('canvas')
canvas.style.cssText = 'width:100%;height:100%'
const map = new AutkMap(canvas, { showUi: false })
const layers = layerPanel(map.controls.layers)
const scale = legendPanel(map.controls.legend)
const tools = selectionToolbar(map.controls.selection, { flow: false })
const view = overlay({ content: canvas, topCenter: tools })

const workspace = workspaceLayout({
  panels: {
    view: { content: view, desktop: 'background' },
    layers: { content: layers, desktop: 'right' },
    scale: { content: scale, desktop: 'bottom' },
  },
  desktop: { right: { width: 340, resizable: true } },
})
workspace.element.style.height = '80dvh'
document.body.append(workspace.element)
await map.init()
```

Load layers normally. The scale follows the active thematic layer and hides when none is active. To release the view, dispose the three adapters, the workspace and the overlay, then call `map.destroy()`. The standalone map UI remains the default when `showUi` is omitted.
