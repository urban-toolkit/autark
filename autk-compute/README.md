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
| Discover, run or fit an algorithm | `listAlgorithms`, `run`, `fit`, `pipeline` |
| Compute on features, render viewpoints or trace rays | `gpgpuPipeline`, `renderPipeline`, `raycastPipeline` |
| Reuse geometry for directional or camera passes, or reuse a ray index | `prepareRender`, `prepareRaycast` |
| Combine GPU operations or summarize ordered masks | `workspace`, `reduceRuns` |

Use a registered algorithm for a collection-wide analysis. Choose a pipeline for a custom formula, camera measurement or geometric query. Inside `workspace()`, compose multiple passes and read only the final values. The specialized classes `ComputeGpgpu`, `ComputeRender`, `ComputeRaycast` and `GpuWorkspace` remain available independently.

The [104 runnable examples](../.doc/COMPUTE-EXAMPLES.md) include input data, expected values and a command to run each example in Chrome.

[Quick start](#quick-start) · [Algorithms](#gpu-analytics) · [Models](#fit-and-reuse-a-model) · [Fields](#structured-feature-data) · [Raycasting](#trace-a-line-of-sight) · [GPU composition](#combine-gpu-operations)

## Installation

```bash
npm install @urban-toolkit/autk-compute
```

Requires a WebGPU-enabled browser (Chrome/Edge by default). ESM, CommonJS, and browser-script builds are supported.

## Quick start

Four buildings have a mean height of 7 m. The second calculation finds how much height exceeds an 8 m limit across all buildings. The reduction reads back one number.

```ts
import { AutkComputeEngine } from '@urban-toolkit/autk-compute'
import type { FeatureCollection } from 'geojson'

const engine = new AutkComputeEngine()
const buildings: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: [2, 4, 10, 12].map(height => ({
    type: 'Feature', geometry: null, properties: { height },
  })),
}

const result = await engine.run({
  algorithm: 'descriptive-statistics',
  collection: buildings,
  attributes: ['height'],
})
console.log(result.statistics!.height.mean) // 7

const excess = await engine.workspace(async gpu => {
  const heights = await gpu.gpgpuPipeline({
    collection: buildings,
    variableMapping: { h: 'height' },
    wgslBody: 'return max(h - 8.0, 0.0);',
  })
  const total = await gpu.reduce(heights.output, 'sum')
  return (await gpu.read(total))[0]
})
console.log(excess) // 6
```

## GPU analytics

Use `engine.listAlgorithms()` to inspect registered definitions. The 16 built-ins cover the following tasks.

| Task | Algorithm names |
| --- | --- |
| Summarize and rescale | `descriptive-statistics`, `correlation-matrix`, `standardize`, `min-max` |
| Reduce dimensions and cluster | `pca`, `kmeans`, `dbscan` |
| Predict a number or class | `linear-regression`, `ridge-regression`, `logistic-regression`, `knn-regression`, `knn-classification` |
| Analyze neighborhoods and density | `moran-i`, `kde` |
| Find directed paths | `shortest-path`, `multi-source-shortest-path` |

An `AlgorithmDefinition` describes the inputs, parameters and execution of one method. [Register that definition](../.doc/COMPUTE-EXAMPLES.md#48-check-register-inspect-and-remove-an-algorithm) with `registerAlgorithm` to call it by name. Native and external definitions share the same public workspace operations. See [numerical references](../test/README.md#compute-numerical-references) for the conventions and tolerances.

### Fit and reuse a model

The quick start supplies the heights. Train a scaler on them and group the normalized values into two clusters.

```ts
const scaler = await engine.fit({
  algorithm: 'standardize', collection: buildings,
  attributes: ['height'], outputColumns: ['heightZ'],
});
const scaled = await scaler.transform(buildings);
const clusters = await engine.run({
  algorithm: 'kmeans', collection: scaled,
  attributes: ['compute.heightZ'],
  parameters: { k: 2, seed: 42 }, resultField: 'cluster',
});
console.log(clusters.metrics, clusters.collection.features[0].properties?.compute.cluster);
```

Use `ComputeModel.fromJSON(model.toJSON())` to restore a fitted model. For a reusable sequence, train once and apply the entire transformation to a new collection named `otherBuildings` with the same input attributes.

```ts
const pipeline = engine.pipeline([
  { algorithm: 'standardize' },
  { algorithm: 'kmeans', parameters: { k: 2 }, resultField: 'cluster' },
]);
const fitted = await pipeline.fit({ collection: buildings, attributes: ['height'] });
const predictions = await fitted.predict(otherBuildings);
```

Use `ComputePipelineModel.fromJSON` to restore the ordered stages. See [training and saving pipelines](../.doc/COMPUTE-EXAMPLES.md#training-and-saving-pipelines) for examples with structured parameters and learned state.
Workspace models expire with their callback. Use `engine.fit` for portable models.

### Structured feature data

Use `batchSize` on descriptive statistics, scalers and independent fitted predictions to bound the number of rows handled together. For a stream of dense chunks, `gpu.summarizeBatches(chunks, cols)` computes one global summary. Check `gpu.memory` for live and peak matrix bytes.

For graph algorithms, key `weights.neighbors` by session ID. A shortest-path result includes `properties.compute.predecessor` with the previous feature's ID, the source's own ID or `null` for unreachable destinations. The [clinic example](../gallery/src/autk-compute/access.ts) follows these IDs to draw the route.

An algorithm definition can list `featureReferences` by matrix name. Return a single-column `u32` matrix per name with one local offset per input and the row count for a missing match. Collection execution converts each offset into a session ID or `null` in the named output. Workspace execution keeps the matrix on the GPU.

Custom algorithms and GPGPU programs can declare an `inputs` schema for scalars, vectors, matrices, sequences, time series, images, tensors and GeoJSON geometry. Return named `outputs` to add fields under `properties.compute`. An algorithm can also return independent `matrices` such as a covariance matrix.

Use `gpu.uploadFields` to prepare inputs once. Pass `result.outputs` to another algorithm as `inputs` or to a GPGPU program as `fields`. Download selected values with `gpu.readFields`. See the [structured data examples](../.doc/COMPUTE-EXAMPLES.md#structured-inputs-and-outputs).

## Feature identity in results

Algorithm results, model predictions, feature formulas and rendered viewpoints expose typed `feature.autkId` values. Pass those IDs directly to Map or Plot. An aggregate receives a new ID and lists contributing IDs in `properties.sourceAutkIds`.

For object visibility, each `RenderObjectMetric` in `properties.compute.render.objects` includes `layerId`, `autkId` and `objectId`. Use `autkId` for linked selections. The string `objectId` carries the configured domain key or defaults to the string form of the session ID. GPU object results expose the same references in `result.objects`, one per matrix column. See the [skyline example](../gallery/src/autk-compute/skyline.ts).

## Trace a line of sight

When working with DB output, keep all XYZ coordinates in a common projected frame. Supply `crs` on building layers to convert wall heights in meters to the scene units. Mesh vertices and camera positions already use scene units.

For this separate example, supply observer points in `observers` and a collection of building footprints in `buildings`. The values below assume meters. For one query, the engine builds and releases the spatial index automatically.

```ts
const hits = await engine.raycastPipeline({
  layers: [{ id: 'city', type: 'buildings', collection: buildings }],
  coordinateOrigin: [450000, 4636000],
  origins: observers,
  sampling: { type: 'target', target: [450120, 4636010, 24] },
  query: { type: 'closest' },
});
for (const observer of hits.collection!.features) {
  const blocker = hits.hitById(observer.autkId);
  console.log(observer.autkId, blocker?.layerId, blocker?.autkId);
}
```

For multiple directions or an `all` query, use `hits.hitById(observerId, { direction: 1, rank: 2 })` for the third hit along the second direction. Both options default to zero. Missing observers, misses and invalid indices return `undefined`. Packed XYZ origins have no IDs and use `hit(row, rank)`.

For a collection-backed hit, `autkId` identifies the blocker within `layerId`. The enriched observer keeps its own ID. Camera origins and samples use the viewpoint's `autkId`. A generated window has its own ID and carries `sourceAutkId` for its building.

For GPU aggregation over feature layers, allocate `scene.featureCount` counters. Inside `scene.scatter`, use `atomicAdd(&out0[ownerIndex], 1u);`. After reading the counters, `scene.featureValues(counts)` returns one `{ layerId, autkId, value }` per feature, including zero counts. The [caster example](../gallery/src/autk-compute/casters.ts) ranks buildings this way.

For a raw mesh, `ownerIndices` assigns one local owner slot per triangle. Read `ownerIndex`, `partIndex` and `triangleIndex` on raw hits. Keep these offsets separate from session IDs, which can exceed 32 bits.

For repeated queries, call `engine.prepareRaycast({ mesh })` once. Reuse the scene with `scene.run(options)` or `scene.runGpu(gpu, options)`. Call `await scene.dispose()` in a `finally` block when finished.

## Combine GPU operations

A workspace keeps intermediate matrices on the device. Read the values you need before the callback ends. The workspace releases its remaining buffers automatically.

```ts
const sumOfSquares = await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([1, 2, 3]));
  const squared = await gpu.map({
    inputs: [x], rows: x.rows, cols: 1, body: 'return x0[i] * x0[i];',
  });
  return (await gpu.read(await gpu.reduce(squared, 'sum')))[0];
});
console.log(sumOfSquares); // 14
```

See [raycasting and GPU composition](../.doc/COMPUTE-EXAMPLES.md#ray-queries) for multiple hits, directional queries, limits and custom processing.

## Documentation

- [User Guide (`autk-compute`)](https://autarkjs.org/autk-compute/)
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
