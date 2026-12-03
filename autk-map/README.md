<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/logo.svg" alt="Autark Logo" height="120" />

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

Requires a WebGPU-enabled browser (Chrome/Edge by default). ESM, CommonJS, and browser-script builds are supported; see [Package Formats](https://github.com/urban-toolkit/autark/blob/main/.doc/PACKAGE-FORMATS.md).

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

## Documentation

- [User Guide (`autk-map`)](https://autarkjs.org/autk-map/)
- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-map/REFERENCE.md)
- [Examples Gallery](https://autarkjs.org/gallery/)
- [Demo Apps](https://autarkjs.org/demo-apps/)
- [Package Formats](https://github.com/urban-toolkit/autark/blob/main/.doc/PACKAGE-FORMATS.md)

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

<a href="https://oscur.org/"><img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/oscur-logo-gray.png" alt="OSCUR: Open-Source Cyberinfrastructure for Urban Computing" width="220"></a>
