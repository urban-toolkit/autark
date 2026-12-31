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
| Combine GPU operations or summarize ordered masks | `workspace`, `reduceRuns`, `reduceFeatureRuns` |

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

For graph algorithms, key `weights.neighbors` by session ID. A shortest-path result includes `properties.compute.predecessor` with the previous feature's ID, the source's own ID or `null` for unreachable destinations. The [pharmacy example](../gallery/src/autk-compute/pharmacy-routes.ts) follows these IDs to draw the route.

### Return feature references from custom algorithms

Declare the names in `featureReferences` and return opaque GPU references under `references`. This extension computes the distance to the predecessor of each destination. The source points to itself. Unreachable destinations get a missing predecessor and a numeric value of −1.

```ts
import { registerAlgorithm } from '@urban-toolkit/autk-compute';

registerAlgorithm({
  name: 'distance-to-predecessor',
  supportsFit: false,
  featureReferences: ['predecessor'],
  defaultWeightNormalization: 'none',
  async execute({ gpu, input, weights }) {
    if (!weights) throw new Error('Supply a graph of positive costs.');
    const { distance, predecessor } = await gpu.shortestPaths(input, weights);
    const output = await gpu.gatherFeatures(distance, predecessor, { missing: -1 });
    return { output, references: { predecessor } };
  },
});
```

Run it with a binary source attribute and ID-keyed neighbors. Read `result.references?.predecessor.get(id)` on the host. A known feature without a match returns `null`. An ID outside the result returns `undefined`. The enriched feature also carries `properties.compute.predecessor`.

To choose a neighbor by a custom score, call `await gpu.selectNeighbor(scores, weights, 'min')` or use `'max'`. The score matrix must have one scalar per input. Ties in collection-backed graphs favor the smallest session ID. Follow a reference with `gpu.gatherFeatures` to use its values in another device pass. The workspace releases the references when it closes.

Custom algorithms and GPGPU programs can declare an `inputs` schema for scalars, vectors, matrices, sequences, time series, images, tensors and GeoJSON geometry. Return named `outputs` to add fields under `properties.compute`. An algorithm can also return independent `matrices` such as a covariance matrix.

Use `gpu.uploadFields` to prepare inputs once. Pass `result.outputs` to another algorithm as `inputs` or to a GPGPU program as `fields`. Download selected feature attributes with `gpu.readFieldsById`. Use `gpu.readFields` for numerical buffers. See the [structured data examples](../.doc/COMPUTE-EXAMPLES.md#structured-inputs-and-outputs).

### Combine feature values on the GPU

Use `gpu.uploadFields` for independent views of the same identified data. Compute aligns the fields, targets and graph by ID. It rejects mismatched feature sets and anonymous numerical buffers paired with feature graphs. Geometry, sequences and variable-length matrices may be uploaded separately in different orders. Compute realigns entire geometries and sequences by ID without downloading their values. Keep each payload with its own topology or offsets.

For example, use a Point collection called `sites` with a numeric `height` and at least two sites. Each input to `mapFeatures` is a single scalar channel. The WGSL function receives values for the same entity and returns an f32.

```ts
await engine.workspace(async gpu => {
  const fields = await gpu.uploadFields(sites, { height: { type: 'scalar' } });
  const graph = await gpu.spatialWeights({ collection: sites, k: 1 });
  const heights = fields.height.data;
  const nearest = await gpu.selectNeighbor(heights, graph, 'max');
  const nearby = await gpu.gatherFeatures(heights, nearest);
  const difference = await gpu.mapFeatures([heights, nearby], 'return x0 - x1;');
  const neighbors = await gpu.readReferences(nearest);
  for (const [id, change] of await gpu.readById(difference)) {
    console.log(id, neighbors.get(id), change);
  }
});
```

The result of `model.predictResult` includes the same ID-keyed references as a collection run. An algorithm that declares feature references needs the complete graph. A `batchSize` that would split that input is rejected, even if the algorithm declares independent predictions.

## Feature identity in results

Compute assigns missing IDs on the shared source before dispatch. For linked views, identify the source before making separate copies. Collection operations capture the GeoJSON data and relationships they need before yielding. Reordering the caller’s array, editing nested properties or replacing neighbors while a request is pending leaves the submitted calculation unchanged. Use structured-cloneable data for GeoJSON attributes. Copying geometry and properties for the returned collection requires additional host memory.

Algorithm results, model predictions, feature formulas and rendered viewpoints expose typed `feature.autkId` values. Pass those IDs directly to Map or Plot. An aggregate receives a new ID and lists contributing IDs in `properties.sourceAutkIds`.

For object visibility, each `RenderObjectMetric` in `properties.compute.render.objects` includes `layerId`, `autkId` and `objectId`. Use `autkId` for linked selections. The string `objectId` carries the configured domain key or defaults to the string form of the session ID. GPU object results list the available objects in `result.objects`. Request a channel with `await result.objectMetric({ layerId, autkId }, 'sampleRatio')`. With tile-pixel coverage enabled, `'coverage'` and `'visiblePixels'` are also available. For class aggregation, choose a name from `result.classes` and call `await result.classShare(name)`. Read the returned channel with `gpu.readById` and use `result.sampleCounts.get(viewpointId)` for the number of samples. Call `result.dispose()` to release internal buffers early. Extracted channels remain usable in the workspace. See the [skyline example](../gallery/src/autk-compute/compute07.ts).

### Count pixels by your own classes

Class aggregation counts pixels by layer `type`, which also decides how a layer is drawn. Set `countAs` to count a layer under another name. This request draws tree crowns as buildings and counts them as trees.

```ts
const result = await engine.renderPipeline({
  layers: [
    { id: 'buildings', type: 'buildings', collection: buildings },
    { id: 'crowns', type: 'buildings', countAs: 'tree', collection: crowns },
  ],
  viewpoints: { collection: observers },
  aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
});
const { classes } = result.features[0].properties!.compute.render;
console.log(classes.buildings, classes.tree, classes.sky);
```

Layers with the same class add up. To count a collection by an attribute, pass one layer per value. The background needs a name that no layer uses. A request holds up to 255 classes, including the background.

### Camera samples and render batches

A camera sample is one view of the scene from one position in one direction. For example, 1,000 road viewpoints with `sampling: { directions: 1, pitchDeg: 90 }` produce 1,000 upward views. With `sampling: { directions: 4, pitchDeg: 0 }`, the renderer processes 4,000 horizontal views. Each viewpoint still has one result keyed by its `autkId`.

For class and object visibility, `ComputeRender` places each sample in its own tile and submits one render pass per batch. It chooses the batch size automatically from device limits and scene geometry. Each submission targets 100 million triangles. One sample may exceed that target, but the pass must stay within 50 million indexed draws. If even one sample exceeds the draw limit, rendering fails before encoding the pass. No application setting is required.

### Give each viewpoint its own cameras

The `sampling` option points every viewpoint in the same directions. When each viewpoint looks its own way, pass `samples` in place of `strategy` and `sampling`. Here every photo faces its own bearing in degrees clockwise from the projected +Y axis. Use Point features with XYZ coordinates in the same projected workspace as the buildings. This example uses meters on all three axes. For 2D photo locations, supply the camera elevation relative to the scene's height datum as Z before constructing the samples.

```ts
import type { CameraSample } from '@urban-toolkit/autk-compute';
import { ensureAutkIds } from '@urban-toolkit/autk-core';

const viewers = ensureAutkIds(photos);
const samples = viewers.features.map(({ autkId, geometry, properties }): CameraSample => {
  const [x, y, z] = geometry.coordinates;
  const angle = properties.bearing * Math.PI / 180;
  return { autkId, eye: [x, y, z], lookAt: [x + Math.sin(angle), y + Math.cos(angle), z] };
});
const result = await engine.renderPipeline({
  layers: [{ id: 'city', type: 'buildings', collection: buildings }],
  viewpoints: { collection: viewers, samples },
  aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
});
```

Each sample counts for the viewpoint with its `autkId`. The result of a viewpoint covers all of its samples. A viewpoint without samples has a `sampleCount` of 0. Both `eye` and `lookAt` need three finite coordinates. Only the direction between the two distinct points matters. The renderer centers the scene on the bounds of the camera positions unless you supply `coordinateOrigin`. With explicit samples, the viewpoint collection may contain `geometry: null`. The result retains each feature's original geometry. To start from regular samples, call `expandCameraSamples(generateViewOrigins(collection), sampling)`.

### Directional measurements and pixels

For Point receivers, pass optional normals as a `ReadonlyMap<AutkId, Vector3>`. After `scene.run(options)`, use `result.byId.get(id)` to read the count, longest run, prefix and suffix for that receiver. A single direction includes `blocked`. Request `output: 'masks'` to include a per-receiver `mask` in sample order. To combine consecutive batches with the same receiver IDs, use `await engine.reduceFeatureRuns([morning, afternoon])`. It counts uninterrupted runs across the boundary even if the maps have different iteration orders. See the [sunlight example](../gallery/src/autk-compute/compute06.ts).

For layer-backed camera pixels, request `output: ['feature']`. Use `pixels.featureAt(y * pixels.width + x)` to get `{ layerId, autkId }` or `undefined` for the background. Pixel coordinates begin at the upper left. In a GPU workspace, `const featureAt = await pixels.readFeatures()` downloads that channel on demand. The lookup remains usable after the workspace closes.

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
for (const observer of hits.collection.features) {
  const blocker = hits.hitById(observer.autkId);
  console.log(observer.autkId, blocker?.layerId, blocker?.autkId);
}
```

For multiple directions or an `all` query, use `hits.hitById(observerId, { direction: 1, rank: 2 })` for the third hit along the second direction. Both options default to zero. Missing observers, misses and invalid indices return `undefined`. Use `hits.sampleById(observerId, direction)` for the retained hit `count`, `truncated` flag and first hit or miss `value`, along with `blockedCount` and `sampleCount` across all directions. A miss has count zero. Unknown observers and directions return `undefined`. Packed XYZ origins have no IDs and use `hit(row, rank)`.

For a collection-backed hit, `autkId` identifies the blocker within `layerId`. The enriched observer keeps its own ID. Camera origins and samples use the viewpoint's `autkId`. A generated window has its own ID and carries `sourceAutkId` for its building.

To count blockers on the GPU, prepare a scene from feature layers. Each call to `add` accumulates retained hits in the same counters. Layer queries count each building once per layer and ray by default. Equal-distance hits in `closest` and `all` prefer the lowest full session ID, then the lexicographically first layer ID. Use `distinctBy: 'triangle'` for explicit triangle counts. With Point origins, optionally pass `validIds` as a set of observer IDs to `counts.add`. An empty set skips every observer.

```ts
const scene = await engine.prepareRaycast({
  layers: [{ id: 'city', type: 'buildings', collection: buildings }],
  coordinateOrigin: [450000, 4636000],
});
try {
  const totals = await engine.workspace(async gpu => {
    const counts = await scene.createFeatureCounts(gpu);
    await counts.add({
      origins: observers,
      sampling: { type: 'target', target: [450120, 4636010, 24] },
      query: { type: 'all', distinctBy: 'feature', maxHits: 32 },
    });
    return counts.read();
  });
  if (totals.truncated) throw new Error('Increase maxHits before ranking blockers.');
  console.log(totals.blockedCount, totals.features);
} finally {
  await scene.dispose();
}
```

`blockedCount` counts rays that hit at least one feature. Each entry of `features` reports `{ layerId, autkId, value }`, including zero counts. See the [waterfront example](../gallery/src/autk-compute/compute12.ts) for ray casting across multiple targets.

For triangulated buildings, pass a layer with `{ id, triangles }`. Each triangle contains its building's `autkId` and three XYZ `vertices`. Multiple triangles may share the same ID. Hits and counts use the same feature API as GeoJSON layers.

For numerical receivers, `counts.addWeighted(options, { inputs, outputs, maxPerHit, body })` runs a WGSL body per hit. Set `contribution` to a nonnegative integer up to `maxPerHit`. The default is zero. Compute accumulates it for the hit feature. The [Shadows example](../usecases/src/shadows/src/compute-inverse.ts) credits a building only when it first shades a cell in a time slice.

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

## Migrating feature workflows

Compute captures feature inputs at submission. Keep geometry and properties compatible with `structuredClone`. The snapshot needs additional host memory while a request is pending. Later changes to the original features do not alter that request.

These changes remove public dependencies on the order of features and private GPU storage.

- Replace feature-reference matrices, row offsets and missing-row codes with `references` handles. Replace `outputs.predecessor` with `references?.predecessor.get(id)` in collection results. Collection-backed weights keep their adjacency private. Raw numerical graphs can still use `GpuMatrixWeights`.
- For low-level `gpu.pass` calls that read identified matrices, list the numerical destinations in `writable`. Feature data, offsets and topology are read-only. Passes involving only raw numerical matrices still infer binding access.
- For custom algorithms, use `gpu.mapRows({ inputs: [input], cols: 1, body: 'return x0[0] * 2.0;' })` to preserve feature identities. The subscript selects a component of the current feature. Anonymous buffers from arbitrary numerical kernels cannot be attached as feature outputs solely because their lengths match.
- Replace position-aligned feature uploads with `gpu.uploadFields`. Use `gpu.readById` or `gpu.readFieldsById` to associate results with their source. Numerical arrays and matrix operations remain available for raw data.
- Replace GPU render matrix columns with `classShare` and `objectMetric`. Replace array access on `sampleCounts` with `sampleCounts.get(id)`.
- For Point observers, replace a positional validity mask with `validIds`. For layer-backed scenes, use explicit `distinctBy: 'triangle'` to retain the former default. Raw mesh queries still count triangles by default.
- For Point observers, custom WGSL receives `hit`, `direction` and `directionIndex`. Only numerical origin arrays expose `originIndex`. Replace `hit(row, rank)` and packed count arrays with `hitById` and `sampleById`. Replace layer-based `scatter`, `featureCount` and `featureValues` with `createFeatureCounts`. Raw mesh queries with numerical origins keep `runGpu` and `scatter`.
- For Point receivers, replace position-aligned normal arrays and run summaries with ID-keyed maps. Float32Array receivers retain the numerical API. For layer-backed pixels, replace manual indexing of the feature and layer tables with the `feature` channel. The numerical `featureId` and `layerId` channels apply to raw meshes only.
- Saved model parameters keep the existing format. Persist stable domain keys for entities across sessions. Resolve keys to current session IDs when loading an analysis. Recompute results saved only as positions if the original correspondence is unavailable.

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
