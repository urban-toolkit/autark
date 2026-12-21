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

Use **`AutkComputeEngine`** for GPU analytics, raster measurements and ray queries. Choose a single call for an independent query or prepare geometry once for repeated use.

| Task | Engine methods |
| --- | --- |
| Discover, run or fit an algorithm | `listAlgorithms`, `run`, `fit` |
| Compute on features, render viewpoints or trace rays | `gpgpuPipeline`, `renderPipeline`, `raycastPipeline` |
| Reuse geometry for directional or camera passes, or reuse a ray index | `prepareRender`, `prepareRaycast` |
| Combine GPU operations or summarize ordered masks | `workspace`, `reduceRuns` |

To chain operations without downloading intermediate matrices, use `gpu.gpgpuPipeline`, `gpu.renderPipeline`, `gpu.run` and `gpu.fit` inside `engine.workspace`. Read final values with `gpu.read`. Workspace models expire with the callback. Use `engine.fit` for portable models. See [GPU composition](../.doc/archive/compute/REFERENCE.md#keeping-intermediate-results-on-the-gpu).

Built-in and custom algorithms share the same [public numerical primitives](../.doc/archive/compute/REFERENCE.md#numerical-primitives). For example, `gpu.nearestNeighbors` assigns observations to centers in K-means and in a user-defined classifier.

The specialized classes `ComputeGpgpu`, `ComputeRender`, `ComputeRaycast` and `GpuWorkspace` remain available independently.

Explore [reproducible random streams and weighted neighborhoods](../.doc/archive/compute/ML-AND-EXTENSIBILITY.md#random-samples-and-spatial-inference) or compare [global Moran’s I with PySAL](../.doc/archive/compute/IMPLEMENTATION-REVIEW.md#permutation-tests-for-global-moran) using Manhattan taxi pickups.

Start with the [104 runnable Compute examples](../.doc/archive/compute/EXAMPLES.md). Each example includes a small input and an expected result. Use the numbered index to jump from built-in algorithms to custom GPU programs.

See the [architecture guide](../.doc/archive/compute/ARCHITECTURE.md) to trace an API call to its implementation and tests.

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

The engine includes [16 registered algorithms](../.doc/archive/compute/ML-AND-EXTENSIBILITY.md), including Gaussian KDE, binary logistic regression and weighted shortest paths. [Reference checks](../.doc/archive/compute/ALGORITHM-VALIDATION.md) compare the implementations with NumPy, SciPy, scikit-learn and PySAL. Register custom algorithms with `registerAlgorithm`. This example trains a scaler and clusters buildings on two numeric attributes.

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

Use `ComputeModel.fromJSON(model.toJSON())` to restore a fitted model. For a reusable sequence, train once and apply the entire transformation to new rows.

```ts
const pipeline = compute.pipeline([
  { algorithm: 'standardize' },
  { algorithm: 'kmeans', parameters: { k: 3 }, resultField: 'cluster' },
]);
const fitted = await pipeline.fit({ collection: buildingsGeojson, attributes: ['height', 'area'] });
const predictions = await fitted.predict(otherBuildings);
```

Use `ComputePipelineModel.fromJSON` to restore the ordered stages. See [training and saving pipelines](../.doc/archive/compute/EXAMPLES.md#training-and-saving-pipelines) for examples with structured parameters and learned state.
The technical reference covers GPU workspace composition, grouped execution, pixel coverage and prepared directional scenes.

### Structured feature data

Use `batchSize` on descriptive statistics, scalers and independent fitted predictions to bound the number of rows handled together. For a stream of dense chunks, `gpu.summarizeBatches(chunks, cols)` computes one global summary. See [precision, batching, iteration and index selection](../.doc/archive/compute/SCALING.md).

Custom algorithms and GPGPU programs can declare an `inputs` schema for scalars, vectors, matrices, sequences, time series, images, tensors and GeoJSON geometry. Return named `outputs` to add fields under `properties.compute`. An algorithm can also return independent `matrices` such as a covariance matrix.

Use `gpu.uploadFields` to prepare inputs once. Pass `result.outputs` to another algorithm as `inputs` or to a GPGPU program as `fields`. Download selected values with `gpu.readFields`. See the [structured data examples](../.doc/archive/compute/EXAMPLES.md#structured-inputs-and-outputs).

## Trace a line of sight

Use projected XYZ points and building geometry in the same metric frame. For one query, the engine builds and releases the spatial index automatically.

```ts
const result = await compute.raycastPipeline({
  layers: [{ id: 'city', type: 'buildings', collection: buildings }],
  coordinateOrigin: [450000, 4636000],
  origins: observers,
  sampling: { type: 'target', target: [450120, 4636010, 24] },
  query: { type: 'closest' },
});
console.log(result.hit(0)?.autkId, result.collection);
```

For repeated queries, call `compute.prepareRaycast({ mesh })` once. Reuse the scene with `scene.run(options)` or `scene.runGpu(gpu, options)`. Call `await scene.dispose()` in a `finally` block when finished.

## Combine GPU operations

A workspace keeps intermediate matrices on the device. Read the values you need before the callback ends. The workspace releases its remaining buffers automatically.

```ts
const sumOfSquares = await compute.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([1, 2, 3]));
  const squared = await gpu.map({
    inputs: [x], rows: x.rows, cols: 1, body: 'return x0[i] * x0[i];',
  });
  return (await gpu.read(await gpu.reduce(squared, 'sum')))[0];
});
console.log(sumOfSquares); // 14
```

See [raycasting and GPU composition](../.doc/archive/compute/REFERENCE.md#raycasting) for multiple hits, directional queries, limits and custom processing.

## Documentation

- [User Guide (`autk-compute`)](https://autarkjs.org/autk-compute/)
- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/.doc/archive/compute/REFERENCE.md)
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
