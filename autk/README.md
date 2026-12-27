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

**`@urban-toolkit/autk`** groups the modules into six namespaces. For example, `import { map } from '@urban-toolkit/autk'` gives you `map.AutkMap`. To import the class directly, use `import { AutkMap } from '@urban-toolkit/autk/map'`. The other module subpaths are `/core`, `/db`, `/compute`, `/plot` and `/ui`.

The optional `@urban-toolkit/autk/map-ui` entry provides `layerPanel`, `legendPanel` and `selectionToolbar` for maps using Autark UI. Each takes the corresponding model from `map.controls`. Import `@urban-toolkit/autk-ui/styles.css` when using these components.

[Quick start](#quick-start) · [Map controls](#compose-map-controls-with-autark-ui) · [Modules](#modules)

## Installation

```bash
npm install @urban-toolkit/autk
```

ESM, CommonJS, and browser-script builds are supported.

## Quick start

Link a map to a scatterplot using three stops. Click a point in either view to highlight the same stop in the other. Use a WebGPU browser, a canvas with ID `map` and a container with ID `plot`. Give both elements a visible width and height.

```ts
import { ensureAutkIds } from '@urban-toolkit/autk/core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk/map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk/plot';

const stops = {
  type: 'FeatureCollection' as const,
  features: [[12, 5], [31, 8], [20, 2]].map(([trips, delay], i) => ({
    type: 'Feature' as const, properties: { trips, delay },
    geometry: { type: 'Point' as const, coordinates: [-73.99 + i * 0.01, 40.75] },
  })),
};
const source = ensureAutkIds(stops);
const map = new AutkMap(document.querySelector<HTMLCanvasElement>('#map')!, { pickOn: 'click' });
await map.init();
map.loadCollection('Stops', { type: 'points', collection: stops, sourceCrs: 'EPSG:4326' });
map.updateRenderInfo('Stops', { isClick: true });
map.fitBounds();
map.draw();

const plot = new AutkPlot(document.querySelector<HTMLElement>('#plot')!, {
  type: 'scatterplot',
  collection: stops,
  attributes: { axis: ['trips', 'delay'] },
  events: [PlotEvent.CLICK],
});
map.events.on(MapEvent.CLICK, ({ kind, selection }) => { if (kind === 'feature') plot.setSelection(selection); });
plot.events.on(PlotEvent.CLICK, ({ selection }) => map.setSelection('Stops', selection));

const first = [source.features[0].autkId];
map.setSelection('Stops', first);
plot.setSelection(first);
```

`ensureAutkIds` assigns missing session IDs before either view reads the data. The views can now order those stops differently. For larger datasets, use [DB](../autk-db/README.md#quick-start) to load an identified layer. Call `plot.destroy()` and `map.destroy()` when closing the view.

## Compose map controls with Autark UI

This example imports controls and styles directly from `@urban-toolkit/autk-ui`. Install it alongside `@urban-toolkit/autk` with `npm install @urban-toolkit/autk-ui`. Each adapter returns an element and a disposal function. Attach only the controls your application needs.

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
