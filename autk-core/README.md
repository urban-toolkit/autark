<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-core</h1>

  <p><strong>Shared runtime, CRS reprojection, geometry, camera, and color utilities for Autark.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-core`** provides the shared low-level primitives used across all Autark packages, including Proj4js CRS transformations, named spatial selections, color maps, camera math, and polygon triangulation.

## Installation

```bash
npm install @urban-toolkit/autk-core
```

ESM, CommonJS, and browser-script builds are supported. See [Package Formats](https://github.com/urban-toolkit/autark/blob/main/.doc/PACKAGE-FORMATS.md).

## Usage

Register a custom projection, reproject a GeoJSON collection into Autark's default metric workspace CRS, and generate a sequential color map:

```ts
import {
  ColorMap,
  ColorMapInterpolator,
  DEFAULT_WORKSPACE_CRS,
  registerCrs,
  reprojectFeatureCollection,
} from '@urban-toolkit/autk-core';

// Register a custom projected CRS (PROJ or WKT) and reproject GeoJSON
registerCrs('MY:UTM23S', '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs');
const projected = reprojectFeatureCollection(utmGeojson, 'MY:UTM23S', DEFAULT_WORKSPACE_CRS);

// Build a 16-bin Viridis palette over a numeric domain
const palette = ColorMap.getColorMap(ColorMapInterpolator.SEQ_VIRIDIS, 16, [0, 100]);

console.log(projected.features.length, palette.length);
```

## Documentation

- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-core/REFERENCE.md)
- [Documentation](https://autarkjs.org/introduction.html)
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
