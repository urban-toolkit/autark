<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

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

**`@urban-toolkit/autk-compute`** provides three WebGPU execution modes. Choose `ComputeGpgpu` for feature and numerical operations, `ComputeRender` for raster measurements, and `ComputeRaycast` for intersections. Applications can supply custom WGSL without managing WebGPU pipelines.

## Installation

```bash
npm install @urban-toolkit/autk-compute
```

Requires a WebGPU-enabled browser (Chrome/Edge by default). ESM, CommonJS, and browser-script builds are supported.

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

## GPU analytics

The engine includes standardization, descriptive statistics, K-means and linear regression. Register custom algorithms with `registerAlgorithm`. This example trains a scaler and clusters buildings on two numeric attributes.

```ts
const scaler = await compute.fit({
  algorithm: 'standardize', collection: buildingsGeojson,
  attributes: ['height', 'area'], outputColumns: ['heightZ', 'areaZ'],
});
const scaled = await scaler.transform(buildingsGeojson);
const result = await compute.run({
  algorithm: 'kmeans', collection: scaled,
  attributes: ['compute.heightZ', 'compute.areaZ'],
  parameters: { k: 3, seed: 42 }, resultField: 'cluster',
});
console.log(result.metrics, result.collection.features[0].properties?.compute.cluster);
```

Use `ComputeModel.fromJSON(model.toJSON())` to restore a fitted model. The technical reference covers GPU workspace composition, grouped execution, pixel coverage and prepared directional scenes.

## Trace a line of sight

Use projected XYZ points and building geometry in the same metric frame. Prepare the spatial index once and reuse it for different targets.

```ts
import { ComputeRaycast } from '@urban-toolkit/autk-compute';

const scene = await new ComputeRaycast().prepare({
  layers: [{ id: 'city', type: 'buildings', collection: buildings }],
  coordinateOrigin: [450000, 4636000],
});
try {
  const result = await scene.run({
    origins: observers,
    sampling: { type: 'target', target: [450120, 4636010, 24] },
    query: { type: 'closest' },
  });
  console.log(result.hit(0)?.autkId, result.collection);
} finally {
  await scene.dispose();
}
```

See [raycasting and GPU composition](REFERENCE.md#raycasting) for multiple hits, directional queries, limits and custom processing.

## Documentation

- [User Guide (`autk-compute`)](https://autarkjs.org/autk-compute/)
- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-compute/REFERENCE.md)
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
