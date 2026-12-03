<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-compute</h1>

  <p><strong>WebGPU computation engine for analytical and render-based urban pipelines.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-compute`** executes WebGPU compute and render-analysis pipelines directly over GeoJSON feature collections, writing results back to `feature.properties.compute`.

## Installation

```bash
npm install @urban-toolkit/autk-compute
```

Requires a WebGPU-enabled browser (Chrome/Edge by default). ESM, CommonJS, and browser-script builds are supported; see [Package Formats](https://github.com/urban-toolkit/autark/blob/main/.doc/PACKAGE-FORMATS.md).

## Usage

Run a custom WGSL compute kernel across every building feature on the GPU:

```ts
import { AutkComputeEngine } from '@urban-toolkit/autk-compute';

const compute = new AutkComputeEngine();

const result = await compute.gpgpuPipeline({
  collection: buildingsGeojson,
  variableMapping: {
    height: 'properties.height',
    footprint: 'properties.area',
  },
  wgslBody: 'return height * footprint;',
  resultField: 'volumeProxy',
});

console.log(result.features[0].properties?.compute?.volumeProxy);
```

## Documentation

- [User Guide (`autk-compute`)](https://autarkjs.org/autk-compute/)
- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-compute/REFERENCE.md)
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
