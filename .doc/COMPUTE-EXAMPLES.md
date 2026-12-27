# Compute examples

[Compute README](../autk-compute/README.md) · [Shared setup](#shared-setup) · [Numerical references](../test/README.md#compute-numerical-references)

For a first pass, [summarize heights](#01-describe-one-column), [write a formula](#07-multiply-each-height-by-a-shared-scalar), [register an algorithm](#48-check-register-inspect-and-remove-an-algorithm), [keep results on the GPU](#53-pass-a-feature-calculation-to-an-algorithm) and [save a trained pipeline](#68-restore-a-supervised-pipeline-and-predict-on-a-new-site).

## Run the examples

Run these commands from the repository root. The first two work without a GPU. The others use the built workspace package and a WebGPU-enabled Chrome installation.

```sh
node autk-compute/test/run-examples.mjs --list
node autk-compute/test/run-examples.mjs --source 07
make build
node autk-compute/test/run-examples.mjs 07
node autk-compute/test/run-examples.mjs
```

`--source` prints a complete TypeScript example, including the shared data and any setup specific to the section. To copy a block by hand, include the [shared setup](#shared-setup) and any setup at the start of its section. Each `// =>` comment gives the expected console value. The runner type-checks the code and compares numeric results with an absolute tolerance of 0.00001.

## Choose a chapter

- [How do algorithms work?](#how-do-algorithms-work)
- [How do I train once and predict later?](#how-do-i-train-once-and-predict-later)
- [Who receives a result and which features can it read?](#who-receives-a-result-and-which-features-can-it-read)
- [Can a feature contain a geometry, series or image?](#can-a-feature-contain-a-geometry-series-or-image)
- [What stays on the GPU?](#what-stays-on-the-gpu)
- [How much of the scene is visible?](#how-much-of-the-scene-is-visible)
- [What blocks a ray?](#what-blocks-a-ray)
- [How do I implement a research method?](#how-do-i-implement-a-research-method)

## Shared setup

Use one `AutkComputeEngine` for the pipelines, prepared scenes and workspace. The namespace import also makes standalone utilities, types and extension APIs available. If you only need the engine, import `{ AutkComputeEngine }` directly.

Four observations have heights 2, 4, 10 and 12 meters. Each point has a session ID, a district and a synthetic cost equal to three times its height plus one. The helper `column` extracts one field from the returned collection.

```ts
import * as C from '@urban-toolkit/autk-compute';
import { ensureAutkIds, getFeatureIds } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry, Point } from 'geojson';

const engine = new C.AutkComputeEngine();
const sites = ensureAutkIds<FeatureCollection<Point>>({
  type: 'FeatureCollection',
  features: [2, 4, 10, 12].map((height, i) => ({
    type: 'Feature', autkId: 11 + i,
    geometry: { type: 'Point', coordinates: [i, 0, height] },
    properties: { height, district: i < 2 ? 'A' : 'B', cost: 3 * height + 1 },
  })),
});

function column(fc: FeatureCollection<Geometry | null>, name: string) {
  return fc.features.map(f => f.properties!.compute[name]);
}
```

## How do algorithms work?

Call `engine.run` with an algorithm name. All 16 built-ins are registered when you import Compute. You only need `registerAlgorithm` for your own definitions.

| Name | What the algorithm learns or computes | Where to look |
| --- | --- | --- |
| `descriptive-statistics` | Population statistics for each column | `result.statistics!.height.mean` |
| `standardize` | Means and scales for z-scores | `result.collection` and `result.model!.data` |
| `kmeans` | Cluster centers and one label per row | `properties.compute` on each result feature, plus `result.metrics.inertia` |
| `linear-regression` | Slopes and intercept for one target | `result.model!.data.coefficients`, predictions and fit metrics |
| `pca` | Directions of maximum variance and projected observations | `properties.compute.pc1` and `result.model!.data.explainedVarianceRatio` |
| `moran-i` | Global spatial autocorrelation for one attribute | `result.metrics.moranI` |
| `knn-regression` | Average target value of the closest training rows | `model.predict(newSites)` |
| `knn-classification` | Most frequent numeric class among the closest training rows | `model.predict(newSites)` |
| `dbscan` | Density clusters, with −1 for noise | `result.collection` |
| `min-max` | Training bounds for each attribute | `properties.compute.height_scaled` |
| `correlation-matrix` | Pearson correlations between attributes | `result.matrices!.correlation` |
| `kde` | Gaussian density estimated from training sites | `model.predict(newSites)` |
| `ridge-regression` | L2-regularized linear predictions | `result.model!.data.coefficients` |
| `logistic-regression` | Binary classes or probabilities | `model.predict(newSites)` |
| `shortest-path` | Minimum directed cost from one source | `properties.compute.distance` |
| `multi-source-shortest-path` | Minimum cost from any marked source | `properties.compute.predecessor` |

A single `run` can return a learned model and the results of applying it. Use `fit` when the model alone is enough. Descriptive statistics and global Moran’s I summarize a dataset and have no prediction step.

### How can I inspect the registry?

`engine.listAlgorithms()` and `C.listAlgorithms()` inspect the same registry. The standalone functions also let you check a name with `hasRegisteredAlgorithm` and fetch one definition with `registeredAlgorithm`. Engines sharing a module see the same registrations.

#### 58. Inspect the shared algorithm registry

Each call returns a fresh list. Inspect a definition to discover its input names and output width without running it.

```ts
const names = engine.listAlgorithms().map(def => def.name);
const kmeans = C.listAlgorithms().find(def => def.name === 'kmeans');
console.log([names.includes('kmeans'), kmeans?.outputWidth]); // => [true,1]
```

### Built-in algorithms

**Does the engine call my algorithm once per feature?** The engine calls `execute` once with all the observations. With `attributes: ['height', 'cost']`, the four sites in the [setup](#shared-setup) produce the following row-major `input`.

```text
             height   cost
site 11         2       7
site 12         4      13
site 13        10      31
site 14        12      37
```

A kernel inside `execute` can work per cell, compare rows or reduce a column. Standardizing site 11 requires the mean and deviation of the entire training column. This explains how the same API can return one value per feature or summarize all features.

#### 01. Describe one column

The mean is 7. Variance uses the full population, so the squared deviations sum to 68 and divide by 4.

```ts
const result = await engine.run({
  algorithm: 'descriptive-statistics', collection: sites, attributes: ['height'],
});
const s = result.statistics!.height;
console.log([s.count, s.min, s.max, s.mean, s.variance, s.standardDeviation]); // => [4,2,12,7,17,4.123106]
```

#### 02. Standardize two columns

A z-score measures distance from the mean in standard deviations. Cost equals three times height plus one, so both columns produce the same z-scores.

```ts
const result = await engine.run({
  algorithm: 'standardize', collection: sites, attributes: ['height', 'cost'],
  outputColumns: ['zHeight', 'zCost'],
});
console.log(column(result.collection, 'zHeight')); // => [-1.212678,-0.727607,0.727607,1.212678]
```

#### 03. Cluster observations with K-means

Check which rows belong together. Cluster numbers can swap meaning. Inertia is the sum of squared distances to the assigned centers.

```ts
const result = await engine.run({
  algorithm: 'kmeans', collection: sites, attributes: ['height'], resultField: 'cluster',
  parameters: { k: 2, seed: 42, maxIterations: 20, tolerance: 0.0001 },
});
const [a,b,c,d] = column(result.collection, 'cluster');
console.log([a === b, c === d, a !== c, result.metrics.inertia]); // => [true,true,true,4]
```

#### 04. Fit a line and inspect its error

The synthetic data follows a perfect line. Real applications should also evaluate predictions on held-out data.

```ts
const result = await engine.run({
  algorithm: 'linear-regression', collection: sites, attributes: ['height'],
  target: 'cost', resultField: 'estimate',
});
const { coefficients, intercept } = result.model!.data;
console.log([coefficients[0], intercept[0], result.metrics.rmse, result.metrics.rSquared]); // => [3,1,0,1]
```

### Projection and spatial autocorrelation

#### 78. Project two attributes onto one principal component

In the [shared data](#shared-setup), cost is three times height plus one. The points lie on a line. One component explains all the variance. PCA centers each column. Prepend `standardize` in a pipeline if the units should have equal influence.

```ts
const result = await engine.run({
  algorithm: 'pca', collection: sites, attributes: ['height', 'cost'],
  parameters: { components: 1 },
});
const share = result.model!.data.explainedVarianceRatio[0];
console.log([share, ...column(result.collection, 'pc1')]); // => [1,-15.811388,-9.486833,9.486833,15.811388]
```

#### 79. Inspect the covariance eigenvalues

The three rows are (1, 2), (2, 4) and (3, 6). Their sample covariance matrix has rows (1, 2) and (2, 4). Read just its eigenvalues.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([1,2, 2,4, 3,6]), 2);
  const covariance = await gpu.covariance(x);
  const { values } = await gpu.symmetricEigen(covariance);
  console.log([...await gpu.read(values)]); // => [5,0]
});
```

#### 80. Measure global spatial autocorrelation

Use the closest other point in the XY plane. The two middle sites each have a tie, resolved by the lower row index. The positive result means nearby heights tend to fall on the same side of the mean. This statistic alone gives no significance test.

```ts
const result = await engine.run({
  algorithm: 'moran-i', collection: sites,
  attributes: ['height'], weights: { k: 1 },
});
console.log(result.metrics.moranI); // => 0.529412
```

#### 81. Define neighbors by feature identity

The four sites form a chain. Use session `autkId` values for the keys and neighbors. Here every directed link has weight one. With the default row normalization, each interior site's two neighbors get weight 0.5 each.

```ts
const [a, b, c, d] = getFeatureIds(sites);
const neighbors = new Map([[a,[b]], [b,[a,c]], [c,[b,d]], [d,[c]]]);
const result = await engine.run({
  algorithm: 'moran-i', collection: sites, attributes: ['height'],
  weights: { neighbors, normalization: 'none' },
});
console.log(result.metrics.moranI); // => 0.411765
```

#### 82. Reuse a neighborhood for several attributes

Each row of `points` contains one coordinate. Rows of `values` hold two attributes for the same sites. A spatial lag is a weighted sum of neighboring values. With row normalization this gives a neighborhood mean for each column.

```ts
await engine.workspace(async gpu => {
  const points = await gpu.upload(new Float32Array([0, 1, 4]));
  const values = await gpu.upload(new Float32Array([2,3, 4,5, 8,9]), 2);
  const weights = await gpu.spatialWeights({ points, k: 2 });
  const lag = await gpu.spatialLag(values, weights);
  console.log([...await gpu.read(lag)]); // => [6,7,5,6,3,4]
});
```

### Neighbors and density

#### 88. Predict a cost from nearby observations

Fit on the four [example sites](#shared-setup). For a new height of 3, the two closest training heights are 2 and 4. Their costs are 7 and 13, so the prediction is 10.

```ts
const model = await engine.fit({
  algorithm: 'knn-regression', collection: sites, attributes: ['height'],
  target: 'cost', parameters: { k: 2 }, resultField: 'estimate',
});
const query = { ...sites, features: [{ ...sites.features[0], properties: { height: 3 } }] };
console.log(column(await model.predict(query), 'estimate')); // => [10]
```

#### 89. Classify a new observation by vote

Encode the districts with numeric class IDs. For height 9 the nearest heights are 10, 12 and 4. Two of the three neighbors belong to class 1.

```ts
const training = { ...sites, features: sites.features.map(f => ({
  ...f, properties: { ...f.properties, label: f.properties!.district === 'A' ? 0 : 1 },
})) };
const model = await engine.fit({
  algorithm: 'knn-classification', collection: training, attributes: ['height'],
  target: 'label', parameters: { k: 3 }, resultField: 'districtId',
});
const query = { ...sites, features: [{ ...sites.features[0], properties: { height: 9 } }] };
console.log(column(await model.predict(query), 'districtId')); // => [1]
```

#### 90. Find clusters and noise with DBSCAN

The first four heights form two pairs. The fifth height is isolated. A core row needs at least `minSamples` observations within `eps`, including itself. DBSCAN labels the supplied dataset in one run.

```ts
const collection = { ...sites, features: [...sites.features,
  { ...sites.features[0], autkId: 15, properties: { height: 30 } },
] };
const result = await engine.run({
  algorithm: 'dbscan', collection, attributes: ['height'],
  parameters: { eps: 2, minSamples: 2 }, resultField: 'cluster',
});
console.log(column(result.collection, 'cluster')); // => [0,0,1,1,-1]
```

#### 91. Apply two reductions to one neighbor search

Both KNN algorithms use the same public operations. Given the two closest observations, calculate a mean and a vote without searching twice. A tied vote picks the smaller label.

```ts
await engine.workspace(async gpu => {
  const reference = await gpu.upload([0, 2, 10]);
  const queries = await gpu.upload([1, 7]);
  const ids = await gpu.nearestNeighbors(queries, { reference, k: 2 });
  const mean = await gpu.neighborReduce(await gpu.upload([4, 6, 12]), ids, 'mean');
  const vote = await gpu.neighborReduce(await gpu.upload([0, 1, 1]), ids, 'mode');
  console.log([[...await gpu.read(mean)], [...await gpu.read(vote)]]); // => [[5,9],[0,1]]
});
```

#### 92. Count neighbors and label connected groups

Three sites form a chain. The last site is an isolated component. Unlike DBSCAN, connected components alone assign a group to every vertex. Pass `{ mask }` to restrict connectivity to selected rows.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload([0, 1, 2, 8]);
  const graph = await gpu.radiusNeighbors(x, { radius: 1 });
  const degree = await gpu.degree(graph);
  const labels = await gpu.connectedComponents(graph);
  console.log([[...await gpu.read(degree)], [...await gpu.read(labels)]]); // => [[1,2,1,0],[0,0,0,1]]
});
```

### How do I register an algorithm?

Suppose you need height squared. For a one-off calculation, [pass a formula to GPGPU](#07-multiply-each-height-by-a-shared-scalar) with `wgslBody: 'return h * h;'`. To expose the calculation under a name, describe it once and register it.

| Piece | Role |
| --- | --- |
| `AlgorithmDefinition` | A TypeScript type. It describes an object with a name, optional input and output rules, and an `execute` callback. |
| `checkAlgorithm(def)` | Checks the declaration without adding it. Registration also performs this check. |
| `registerAlgorithm(def)` | Installs the definition in the module registry. Duplicate names are rejected. |
| `engine.run({ algorithm: def.name, … })` | Binds actual data, calls the definition and delivers its results. |

**Do I need two implementations for CPU and GPU results?** Write one `execute` callback. `engine.run` packs the features and reads back the requested values. `gpu.run` passes the same callback device buffers and returns handles. A caller can then [choose which fields to download](#65-keep-tensors-on-the-gpu-and-download-just-one-field).

Use `gpu.mapRows` for a computation that returns one value or vector per feature. The shader receives the current observation's components in `x0`, `x1` and so on. Use `col` for the output component and `constants` for shared numerical parameters (`c0`, `c1`, ...). Compute aligns identified inputs by `autkId`. A raw `gpu.map`, sort or upload has no verified feature order and cannot be returned as an identified field or prediction. For a numerical workflow without features, those operations still return ordinary matrices.

#### 48. Check, register, inspect and remove an algorithm

The definition calls its input `value`. The caller binds it to `height`. To square costs instead, change the binding to `{ value: 'cost' }`. The shader and registration stay the same.

```ts
const square: C.AlgorithmDefinition = {
  name: 'demo-square', inputs: ['value'], outputWidth: 1,
  defaultColumns: () => ['squared'],
  async execute({ gpu, input }) {
    const output = await gpu.mapRows({ inputs: [input], cols: 1,
      body: 'return x0[0] * x0[0];' });
    return { output };
  },
};
C.checkAlgorithm(square);
C.registerAlgorithm(square);
try {
  const def = C.registeredAlgorithm(square.name)!;
  const out = await engine.run({
    algorithm: def.name, collection: sites, attributes: { value: 'height' },
  });
  console.log([C.hasRegisteredAlgorithm(def.name), column(out.collection, 'squared')]); // => [true,[4,16,100,144]]
} finally { C.unregisterAlgorithm(square.name); }
```

### How does execute learn or compose operations?

Read `input` for a dense matrix or [`inputs` for named fields](#can-a-feature-contain-a-geometry-series-or-image). The engine passes the target during supervised training. On replay, look for `fitted` or `gpuFitted` before doing any training. Each registration here is removed after its example. Keep it registered if you plan to load a model later.

#### 49. Teach a custom model to learn a baseline

A baseline always predicts the mean training cost. Training computes that mean once. A new site has no cost, so inference must use the saved value. `requested.output` lets the callback skip prediction work during a standalone fit.

```ts
const name = 'demo-baseline';
C.registerAlgorithm({
  name, version: 1, requiresTarget: true, outputWidth: 1,
  validateModel(data) {
    if (data.mean?.length !== 1) throw new Error('Expected one mean');
  },
  async execute({ gpu, input, target, fitted, gpuFitted, requested }) {
    const mean = gpuFitted?.mean ?? (fitted
      ? await gpu.upload(Float32Array.from(fitted.mean))
      : await gpu.reduce(target!, 'mean'));
    const model = { mean };
    if (requested?.output === false) return { model };
    const output = await gpu.mapRows({ inputs: [input], constants: [mean], cols: 1, body: 'return c0[0];' });
    return { output, model };
  },
});
try {
  const model = await engine.fit({ algorithm: name, collection: sites,
    attributes: ['height'], target: 'cost', resultField: 'baseline' });
  const next = { ...sites, features: [{ ...sites.features[0], properties: { height: 20 } }] };
  console.log(column(await model.predict(next), 'baseline')); // => [22]
} finally { C.unregisterAlgorithm(name); }
```

#### 50. Compose two algorithms in one workspace

Standardize the columns and pass the GPU result straight into K-means. This recipe returns labels for the current data. For predictions on new data, [fit both stages together](#67-train-a-scaler-and-a-clustering-model-together).

```ts
const name = 'demo-scaled-clusters';
C.registerAlgorithm({
  name, outputWidth: 1,
  async execute({gpu, input, parameters, requested}) {
    const scaled = await gpu.run({ algorithm: 'standardize', input });
    const clusters = await gpu.run({ algorithm: 'kmeans', input: scaled.output!,
      parameters, metrics: requested?.metrics });
    return { output: clusters.output, metrics: clusters.metrics };
  },
});
try {
  const out = await engine.run({ algorithm: name, collection: sites, attributes: ['height','cost'],
    parameters: { k: 2, seed: 42 }, resultField: 'label' });
  const labels = column(out.collection, 'label');
  console.log([new Set(labels).size, out.metrics.converged]); // => [2,true]
} finally { C.unregisterAlgorithm(name); }
```

### Random samples and spatial inference

#### 93. Reproduce a sequence of uniform samples

The same seed and stream reproduce the same column. Change `stream` for another sequence. Results stay on the GPU until you call `read`.

```ts
await engine.workspace(async gpu => {
  const samples = await gpu.random(3, { seed: 73 });
  console.log([...await gpu.read(samples)]); // => [0.08515018,0.02187723,0.78384596]
});
```

#### 94. Shuffle rows without replacement

A permutation contains row indices. Reuse the same order for features and targets to keep observations paired.

```ts
await engine.workspace(async gpu => {
  const values = await gpu.upload([10, 20, 30, 40]);
  const order = await gpu.permutation(4, { seed: 73 });
  const shuffled = await gpu.gather(values, order);
  console.log([...await gpu.read(shuffled)]); // => [40,20,30,10]
});
```

#### 95. Weight neighboring observations

The first site gives its second neighbor three times the weight of its first. Each row of `weights` follows the corresponding row of `ids`.

```ts
await engine.workspace(async gpu => {
  const values = await gpu.upload([10, 20, 30]);
  const ids = await gpu.upload(new Uint32Array([1, 2, 0, 2]), 2);
  const weights = await gpu.upload([1, 3, 1, 1], 2);
  const means = await gpu.neighborReduce(values, ids, 'mean', { weights });
  console.log([...await gpu.read(means)]); // => [27.5,20]
});
```

#### 96. Test positive spatial autocorrelation

Connect four sites in a chain. Keep the links fixed and randomly reassign the values. How often is the shuffled statistic at least as high as the observed one?

```ts
const collection = {
  ...sites,
  features: sites.features.map((f, i) => ({ ...f, properties: { value: i + 1 } })),
};
const [a, b, c, d] = getFeatureIds(sites);
const neighbors = new Map([[a, [b]], [b, [a, c]], [c, [b, d]], [d, [c]]]);
const result = await engine.run({
  algorithm: 'moran-i', collection, attributes: ['value'], weights: { neighbors },
  parameters: { permutations: 999, seed: 73, alternative: 'greater' },
});
console.log([result.metrics.moranI, result.metrics.pValue]); // => [0.4,0.08]
```

There were 79 qualifying shuffles. Adding the observed assignment gives 80 / 1,000. Enumerating all 24 possible assignments gives 2 / 24, or about 0.0833. See the independent checks and the [Manhattan taxi study](../gallery/src/autk-compute/compute14.html).

### Scaling, density and prediction

#### 97. Scale a column to the unit interval

Fit the range once. Values in a future batch can fall outside [0, 1].

```ts
const result = await engine.run({ algorithm: 'min-max', collection: sites, attributes: ['height'] });
console.log(column(result.collection, 'height_scaled')); // => [0,0.2,0.8,1]
```

#### 98. Read the correlation matrix

The matrix uses attribute order on both axes. In this toy data, cost is exactly three times height plus one.

```ts
const result = await engine.run({
  algorithm: 'correlation-matrix', collection: sites, attributes: ['height', 'cost'],
});
console.log([...result.matrices!.correlation.data]); // => [1,1,1,1]
```

#### 99. Estimate density at new locations

Fit one standard Gaussian centered at height 2. Evaluate it at heights 2 and 4. In two spatial dimensions use projected X and Y and select a bandwidth in the same units.

```ts
const model = await engine.fit({
  algorithm: 'kde', attributes: ['height'], parameters: { bandwidth: 1 },
  collection: { ...sites, features: sites.features.slice(0, 1) },
});
const query = { ...sites, features: sites.features.slice(0, 2) };
console.log(column(await model.predict(query), 'kde')); // => [0.39894228,0.05399097]
```

#### 100. Shrink a regression slope

The original slope is 3. The penalty below equals the centered sum of squares of height. This halves the slope while keeping the fitted line through the means.

```ts
const model = await engine.fit({
  algorithm: 'ridge-regression', collection: sites, attributes: ['height'],
  target: 'cost', parameters: { alpha: 68 },
});
console.log(model.data.coefficients[0]); // => 1.5
```

#### 101. Predict a binary class

For a probability of class 1, set `parameters: { output: 'probability' }`. The example checks training predictions. The [long trip study](../gallery/src/autk-compute/compute17.ts) evaluates held-out predictions with a custom scoring algorithm.

```ts
const collection = { ...sites, features: sites.features.map(f => ({
  ...f, properties: { ...f.properties, tall: Number(f.properties!.height > 7) },
})) };
const model = await engine.fit({
  algorithm: 'logistic-regression', collection, attributes: ['height'],
  target: 'tall', resultField: 'prediction',
});
console.log(column(await model.predict(sites), 'prediction')); // => [0,0,1,1]
```

### Shortest paths

Each vertex has a binary source flag. Links are directed and use the original `autkId`. Graph entries specify travel costs. Vertex 14 has no outgoing links.

```ts
const [a, b, c, d] = getFeatureIds(sites);
const neighbors = new Map([
  [a, [{ id: b, weight: 2 }, { id: c, weight: 9 }]],
  [b, [{ id: c, weight: 1 }]],
  [c, [{ id: d, weight: 3 }]],
  [d, []],
]);
function mark(ids: (typeof a)[]) {
  return { ...sites, features: sites.features.map(f => ({
    ...f, properties: { source: Number(ids.includes(f.autkId)) },
  })) };
}
```

#### 102. Find the cheapest route from one source

The route from 11 to 13 costs 3 via 12. Going directly costs 9. The predecessor of site 13 is site 12. Read its typed ID with `result.references?.predecessor.get(c)`. A source points to itself. An unreachable site has a null predecessor.

```ts
const result = await engine.run({
  algorithm: 'shortest-path', collection: mark([a]), attributes: ['source'], weights: { neighbors },
});
console.log([column(result.collection, 'distance'), column(result.collection, 'predecessor')]); // => [[0,2,3,6],[11,11,12,13]]
```

#### 103. Find the closest of two sources

Making 13 a second source cuts the travel cost to 14 from 6 to 3. See the [pharmacy access study](../gallery/src/autk-compute/pharmacy-routes.ts) for a complete route reconstruction.

```ts
const result = await engine.run({
  algorithm: 'multi-source-shortest-path', collection: mark([a, c]),
  attributes: ['source'], weights: { neighbors },
});
console.log(column(result.collection, 'distance')); // => [0,2,0,3]
```

### Matrix memory

#### 104. Track live and peak matrix storage

An uploaded four-element f32 matrix takes 16 bytes. Releasing it lowers live storage and leaves the peak intact.

```ts
await engine.workspace(async gpu => {
  const m = await gpu.upload([1, 2, 3, 4]);
  gpu.release(m);
  console.log([gpu.memory.liveBytes, gpu.memory.peakBytes]); // => [0,16]
});
```

## How do I train once and predict later?

Use `engine.fit` to train one algorithm. Use `engine.pipeline(steps).fit` when preprocessing and prediction must be saved together. Both return portable models. The examples use a synthetic relationship where cost = 3 × height + 1.

| I want to… | Call |
| --- | --- |
| Inspect learned values | `model.data` on an individual model |
| Annotate a new collection | `model.predict(collection)` or `model.transform(collection)` |
| Also retrieve named outputs or independent matrices | `model.predictResult(collection)` |
| Keep predictions on the device | `model.predictGpu(gpu, input)` |
| Save the model, its bindings and version | `JSON.stringify(model)` |
| Restore it | `ComputeModel.fromJSON` for one algorithm or `ComputePipelineModel.fromJSON` for a pipeline |

### When should I call fit instead of run?

`run` gives the answers for this dataset. `fit` skips downloading training predictions. Use the fitted model for another dataset so its measurements stay comparable to the training rows.

#### 05. Reuse a fitted transformation

The training mean stays fixed even when transforming a single row. Default standardized column names end in `_z`.

```ts
const scaler = await engine.fit({
  algorithm: 'standardize', collection: sites, attributes: ['height'],
});
const first = await scaler.transform({ ...sites, features: sites.features.slice(0, 1) });
console.log(column(first, 'height_z')); // => [-1.212678]
```

#### 06. Save a model and predict a new value

Only the input attribute is needed for prediction. A height of 6 should cost 19.

```ts
const model = await engine.fit({
  algorithm: 'linear-regression', collection: sites, attributes: ['height'],
  target: 'cost', resultField: 'estimate',
});
const json = JSON.stringify(model.toJSON());
const restored = C.ComputeModel.fromJSON(JSON.parse(json));
const next = { ...sites, features: [{ ...sites.features[0], properties: { height: 6 } }] };
console.log(column(await restored.predict(next), 'estimate')); // => [19]
```

### Training and saving pipelines

The first step receives the training attributes. Subsequent steps receive the previous GPU matrix or matching named fields. Each step must learn a reusable model. Only the last step can require a target. Intermediate features stay on the GPU during execution. The portable snapshot stores the stages in order. When loading a pipeline with custom steps, first register their definitions with the same versions.

**Why save the scaler?** If you standardize a single new row by fitting it again, its standardized value is always zero. A fitted scaler locates that row relative to the original population.

#### 67. Train a scaler and a clustering model together

Fit both stages on all four sites. Predict one site at a time with the saved scaler and centroids. Cluster numbers are arbitrary, so compare membership.

```ts
const pipeline = engine.pipeline([
  { algorithm: 'standardize' },
  { algorithm: 'kmeans', parameters: { k: 2, seed: 42 }, resultField: 'group' },
]);
const model = await pipeline.fit({ collection: sites, attributes: ['height'] });
async function group(index: number) {
  const one = { ...sites, features: [sites.features[index]] };
  return column(await model.predict(one), 'group')[0];
}
const a = await group(0);
console.log([a === await group(1), a === await group(3)]); // => [true,false]
```

#### 68. Restore a supervised pipeline and predict on a new site

The final stage learns cost from standardized height. The new site has no cost. Both stages reuse their learned values.

```ts
const model = await engine.pipeline([
  { algorithm: 'standardize' },
  { algorithm: 'linear-regression', resultField: 'estimate' },
]).fit({ collection: sites, attributes: ['height'], target: 'cost' });

const json = JSON.stringify(model);
const restored = C.ComputePipelineModel.fromJSON(JSON.parse(json));
const next = { ...sites, features: [{ ...sites.features[0], properties: { height: 20 } }] };
console.log(column(await restored.predict(next), 'estimate')); // => [61]
```

### What is the difference between parameters and a model?

You choose `parameters` before training. The algorithm learns `model` from observations. For K-means you choose `k` and a seed. Training finds the centroids. Read them through `result.model!.data.centroids`. You only need `toJSON()` for the full snapshot.

Custom definitions can declare `validateParameters` and `validateModel`. Configuration values must survive a JSON round trip. The default learned format is a set of numeric arrays. Choose `modelFormat: 'structured'` to store labels, trees, matrices or shaped tensors.

#### 69. Give a custom algorithm structured options

The algorithm accepts a string, a flag and a list of weights. Narrow the values before using them. The shader receives the selected weights through a buffer.

```ts
C.registerAlgorithm({
  name: 'weighted-sum',
  async execute({ gpu, input, parameters }) {
    const { mode, normalize, weights } = parameters;
    if (mode !== 'sum' || typeof normalize !== 'boolean' || !Array.isArray(weights) ||
        weights.length !== 2 || !weights.every(Number.isFinite)) throw new Error('Invalid options');
    const w = await gpu.upload(Float32Array.from(weights));
    const body = 'let s = x0[0]*c0[0] + x0[1]*c0[1];';
    const output = await gpu.mapRows({ inputs: [input], constants: [w], cols: 1,
      body: body + (normalize ? 'return s / (c0[0]+c0[1]);' : 'return s;') });
    return { output };
  },
});
try {
  const result = await engine.run({ algorithm: 'weighted-sum', collection: sites,
    attributes: ['height', 'cost'], parameters: { mode: 'sum', normalize: true, weights: [1, 1] } });
  console.log(column(result.collection, 'weighted-sum')); // => [4.5,8.5,20.5,24.5]
} finally { C.unregisterAlgorithm('weighted-sum'); }
```

#### 70. Save a learned matrix alongside category names

Learn the average height and label sites above that threshold. The reduction returns a GPU matrix. Its dimensions and values survive JSON export. After restoration the engine supplies the matrix in `gpuFitted`.

```ts
C.registerAlgorithm({
  name: 'height-band', modelFormat: 'structured',
  async execute({ gpu, input, gpuFitted, requested }) {
    const threshold = gpuFitted?.threshold ?? await gpu.reduce(input, 'mean');
    const model = { threshold, labels: ['short', 'tall'] };
    if (requested?.output === false) return { model };
    const output = await gpu.mapRows({ inputs: [input], constants: [threshold], cols: 1,
      body: 'return select(0.0, 1.0, x0[col] > c0[0]);' });
    return { output, model };
  },
});
try {
  const model = await engine.fit({ algorithm: 'height-band', collection: sites, attributes: ['height'] });
  const restored = C.ComputeModel.fromJSON(JSON.parse(JSON.stringify(model)));
  const result = await restored.predict(sites);
  console.log([model.data.labels, column(result, 'height-band')]); // => [["short","tall"],[0,0,1,1]]
} finally { C.unregisterAlgorithm('height-band'); }
```

### Can I keep using the GPU after loading a model?

Portable prediction uploads the required weights. When all training and prediction happen within one callback, [`gpu.fit`](#54-fit-once-and-predict-on-a-new-matrix) keeps a workspace-local model alive until the callback ends.

#### 71. Feed predictions from a restored pipeline into a GPU reduction

Predict two costs from a workspace matrix in the original column order. The reduction computes their average before the first download.

```ts
const model = await engine.pipeline([
  { algorithm: 'standardize' },
  { algorithm: 'linear-regression' },
]).fit({ collection: sites, attributes: ['height'], target: 'cost' });
const restored = C.ComputePipelineModel.fromJSON(JSON.parse(JSON.stringify(model)));
await engine.workspace(async gpu => {
  const heights = await gpu.upload(new Float32Array([3, 5]));
  const predictions = await restored.predictGpu(gpu, heights);
  const mean = await gpu.reduce(predictions.output!, 'mean');
  const before = gpu.readbacks.reads;
  console.log([before, ...await gpu.read(mean)]); // => [0,13]
});
```

## Who receives a result and which features can it read?

Start with one expression for a site's height. Then change the scope. The four sites have heights 2, 4, 10 and 12. The first pair belongs to district A and the second to district B.

| Question | Scope | Result |
| --- | --- | --- |
| What is twice each height? | `feature`, the default | Four site values, 4, 8, 20 and 24 |
| What is the total height in each district? | `group` | Two district totals, 6 and 22 |
| What is the total across all sites? | `collection` | One total, 28 |
| How tall is the first neighbor of each site? | `feature-set` | One answer per site, even for an empty neighbor list |

Use `variableMapping` to bind feature paths and `uniforms` for shared scalar values. The GPU runs the WGSL expression. Read the returned collection under `properties.compute`. For named image or tensor outputs use [a structured program](#can-a-feature-contain-a-geometry-series-or-image).

### Feature calculations

TypeScript selects the inputs. WGSL describes what the GPU computes for one feature. `engine.gpgpuPipeline` and `new C.ComputeGpgpu().run` accept the same requests.

```ts
const rows = { collection: sites, variableMapping: { h: 'properties.height' } };
const readings = {
  ...sites, features: sites.features.map(f => ({
    ...f, properties: { pair: [3, 5], grid: [[1, 2], [3, 4]] },
  })),
};
```

#### 07. Multiply each height by a shared scalar

Do I need to migrate code that already calls `ComputeGpgpu.run`? No. The engine delegates to that method. Here the same request goes through both entry points so you can compare their results. In an application, call either one once.

```ts
const request = {
  ...rows, scope: { type: 'feature' } as const, uniforms: { factor: 2 },
  wgslBody: 'return h * factor;', resultField: 'twice',
};
const a = await engine.gpgpuPipeline(request);
const b = await new C.ComputeGpgpu().run(request);
console.log([column(a, 'twice'), column(b, 'twice')]); // => [[4,8,20,24],[4,8,20,24]]
```

#### 08. Return several fields in one pass

`OutputArray` follows the order of `outputColumns`. Read the returned features to see the new properties.

```ts
const out = await new C.ComputeGpgpu().run({
  ...rows, outputColumns: ['original', 'squared'],
  wgslBody: 'return OutputArray(h, h * h);',
});
console.log(column(out, 'squared')); // => [4,16,100,144]
```

#### 09. Weight a per-feature array

Each row has its own pair. All rows share the same weights.

```ts
const out = await engine.gpgpuPipeline({
  collection: readings, variableMapping: { v: 'pair' }, attributeArrays: { v: 2 },
  uniformArrays: { weights: [0.25, 0.75] }, resultField: 'score',
  wgslBody: 'return v[0] * weights[0] + v[1] * weights[1];',
});
console.log(column(out, 'score')); // => [4.5,4.5,4.5,4.5]
```

#### 10. Index a per-feature matrix and a shared matrix

Matrices use row-major order. The bottom-right value is 4. Multiply it by the first shared value, 2.

```ts
const out = await engine.gpgpuPipeline({
  collection: readings, variableMapping: { m: 'grid' },
  attributeMatrices: { m: { rows: 2, cols: 2 } },
  uniformMatrices: { scale: { data: [[2, 3]], cols: 2 } },
  wgslBody: 'return m[1u * m_cols + 1u] * scale[0];', resultField: 'scaled',
});
console.log(column(out, 'scaled')); // => [8,8,8,8]
```

#### 11. Handle variable-length matrices

Use `rows: 'auto'` and check the row count before indexing an empty matrix.

```ts
const varying = { ...sites, features: sites.features.map((f,i) => ({
  ...f, properties: { samples: i === 0 ? [] : [[i, 9]] },
})) };
const out = await engine.gpgpuPipeline({
  collection: varying, variableMapping: { m: 'samples' },
  attributeMatrices: { m: { rows: 'auto', cols: 2 } }, resultField: 'first',
  wgslBody: 'if (m_rows == 0u) { return -1.0; } return m[0];',
});
console.log(column(out, 'first')); // => [-1,1,2,3]
```

#### 12. Traverse GeoJSON geometry

Two disjoint line segments have lengths 3 and 4. Visiting each line node separately avoids measuring the gap. The same tree representation handles points, polygon rings, multipart geometries and nested collections. See the node kinds.

```ts
const lines: FeatureCollection = { type: 'FeatureCollection', features: [{
  type: 'Feature', properties: {}, geometry: { type: 'MultiLineString',
    coordinates: [[[0,0],[3,0]], [[10,0],[10,4]]] },
}] };
const out = await engine.gpgpuPipeline({
  collection: lines, variableMapping: { g: 'geometry' }, resultField: 'length',
  wgslBody: `
    var total = 0.0;
    for (var n = g.index; n < g.next; n++) {
      let line = g_node(n);
      if (line.kind != 3u) { continue; }
      for (var p = line.pointStart; p + 1u < line.pointEnd; p++) {
        total += distance(g_points[p].xy, g_points[p + 1u].xy);
      }
    }
    return total;`,
});
console.log(column(out, 'length')); // => [7]
```

### Groups and relationships

With a reduction, `wgslBody` computes one value per member. Compute combines those values in parallel. Without a reduction, your group body can traverse members in order. The latter is useful when the formula depends on which member comes first.

A group produces one result per key. A feature set keeps one result per primary feature. Session IDs in a membership map are independent of row order.

```ts
const values = { collection: sites, variableMapping: { h: 'height' }, resultField: 'value' };
```

#### 13. Reduce a whole collection

The mean is 28 / 4 = 7. `count` returns the number of rows. `any` and `all` treat a nonzero value as true.

```ts
const answers = [];
for (const reduction of ['sum','mean','min','max','count','any','all'] as const) {
  const out = await engine.gpgpuPipeline({
    ...values, scope: { type: 'collection' }, reduction, wgslBody: 'return h;',
  });
  answers.push(column(out, 'value')[0]);
}
console.log(answers); // => [28,7,2,12,4,1,1]
```

#### 14. Sum heights by district

Group order follows the first appearance of each key. The first district comes from sites 11 and 12.

```ts
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'group', groupBy: 'district' },
  wgslBody: 'return h;', reduction: 'sum',
});
console.log([column(out, 'value'), out.features[0].properties!.sourceAutkIds]); // => [[6,22],[11,12]]
```

#### 15. Write a custom group calculation

Omit `reduction` to run the body once per group. Subtract the first height from the last.

```ts
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'group', groupBy: 'district' },
  wgslBody: 'return hAt(groupSize - 1u) - hAt(0u);',
});
console.log(column(out, 'value')); // => [2,2]
```

#### 16. Compare each site with one shared set

Omitting `members` makes all secondary features available to each primary feature. Here the last site is the reference.

```ts
const set = { collection: sites, variableMapping: { other: 'height' } };
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'feature-set', set },
  wgslBody: 'return otherAt(setSize - 1u) - h;',
});
console.log(column(out, 'value')); // => [10,8,2,0]
```

#### 17. Supply different neighbors for each site

An empty list explicitly means no neighbors. The order of each list determines who comes first.

```ts
const [a, b, c, d] = getFeatureIds(sites);
const members = new Map([[a,[c,d]], [b,[]], [c,[a]], [d,[b]]]);
const set = { collection: sites, members, variableMapping: { neighbor: 'height' } };
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'feature-set', set },
  wgslBody: 'if (setSize == 0u) { return -1.0; } return neighborAt(0u);',
});
console.log(column(out, 'value')); // => [10,-1,2,4]
```

#### 18. Read a related array, matrix and geometry

Member access uses a member index and, for arrays and matrices, a flat element index. The first member contributes 2 + 3 + 2.

```ts
const set = {
  collection: { ...sites, features: sites.features.map(f => ({
    ...f, properties: { pair: [1,2], grid: [[3,4]] },
  })) },
  variableMapping: { v: 'pair', m: 'grid', g: 'geometry' },
  attributeArrays: { v: 2 }, attributeMatrices: { m: { rows: 1, cols: 2 } },
};
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'feature-set', set },
  wgslBody: 'return vAt(0u, vLength(0u)-1u) + mAt(0u,0u) + g_points[gAt(0u).pointStart].z;',
});
console.log(column(out, 'value')); // => [7,7,7,7]
```

### Which IDs belong to the results?

A group is a newly created feature with null geometry. Its `properties.sourceAutkIds` identify contributors. Join results to polygons explicitly by the group key if you need district boundaries.

A related set preserves the primary features. Supply a membership entry for every primary `autkId`, including empty lists. Omit `members` only to expose the entire secondary collection to every primary. This can require N × M comparisons. The application can use DB to find neighbors before invoking Compute.

For memberships computed directly on the GPU, see [examples 39 and 40](#39-reduce-fixed-groups-of-row-indices).

## Can a feature contain a geometry, series or image?

Yes. There are two common ways to use a site's measurements.

| Goal | Input | Output |
| --- | --- | --- |
| Extract a few numbers in a shader | `variableMapping` with geometry, arrays and matrices | `resultField` or `outputColumns` |
| Preserve an entire image, series or geometry | An `inputs` schema and an `execute` callback | Named `outputs` with shapes and GPU buffers |

A registered algorithm can use the same schema as a one-off `gpgpuPipeline`. The built-in algorithms expect numeric columns. To cluster images, for example, first decide which pixel values or descriptors should be comparable across sites, then pass a dense numeric matrix to K-means.

### How do I extract numbers for another algorithm?

Bind `'geometry'` for the actual feature geometry and `'properties.geometry'` for an ordinary property named geometry. This shortcut preserves the feature order. It lets us choose exactly three values to summarize.

#### 59. Analyze a point, a time series and an image patch per feature

Each site is a nonempty point with three ordered readings and a 2 × 2 grayscale patch. Extract the X coordinate, the change from first to last reading and the bottom-right pixel. Compute column maxima on the GPU and read just those three numbers.

```ts
const sensors = { ...sites, features: sites.features.map((site, i) => ({
  ...site, properties: { readings: [10, 11, 12 + i], patch: [[0, 1], [2, 100 + i]] },
})) };
await engine.workspace(async gpu => {
  const prepared = await gpu.gpgpuPipeline({
    collection: sensors,
    variableMapping: { g: 'geometry', t: 'readings', img: 'patch' },
    attributeArrays: { t: 3 },
    attributeMatrices: { img: { rows: 2, cols: 2 } },
    outputColumns: ['x', 'change', 'pixel'],
    wgslBody: 'return OutputArray(g_points[g.pointStart].x, t[2] - t[0], img[img_cols + 1u]);',
  });
  const stats = await gpu.run({ algorithm: 'descriptive-statistics', input: prepared.output });
  console.log([...await gpu.read(stats.summary!.max)]); // => [3,5,103]
});
```

### Structured inputs and outputs

Declare the field shape once. For a fixed shape, `mapRows` receives one flattened observation at a time. For variable-length fields and geometry, it transforms each individual item or vertex. Keep the field's layout by spreading the original field into the result.

A property binds by name unless remapped with `attributes`. Geometry defaults to the feature's top-level geometry. Returning a new geometry writes it under `properties.compute`. The original remains available.

#### 60. Transform a color image per site

The three channels of each pixel are adjacent in memory. Keep the image dimensions and replace the pixel buffer in one operation.

```ts
const photos = { ...sites, features: sites.features.map(site => ({
  ...site, properties: { photo: [[[10, 20, 30], [40, 50, 60]]] },
})) };
const result = await engine.gpgpuPipeline({
  collection: photos, inputs: { photo: { type: 'image', height: 1, width: 2, channels: 3 } },
  async execute({ gpu, inputs }) {
    const data = await gpu.mapRows({ inputs: [inputs.photo.data], cols: 6, body: 'return 255.0 - x0[col];' });
    return { outputs: { negative: { ...inputs.photo, data } } };
  },
});
console.log(column(result, 'negative')[0]); // => [[[245,235,225],[215,205,195]]]
```

#### 61. Scale irregular time series without changing the timestamps

Each sensor carries its own history of elapsed minutes and readings. One history is empty. Keep the original field metadata when replacing the values so Compute preserves all series lengths.

```ts
const sensors: FeatureCollection<Point> = {
  type: 'FeatureCollection',
  features: [
    { x: 0, history: [[0, 1], [7, 2]] }, { x: 1, history: [] },
    { x: 2, history: [[3, 4]] }, { x: 3, history: [[1, 5]] },
  ].map(({ x, history }) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [x, 0] }, properties: { history },
  })),
};
C.registerAlgorithm({
  name: 'double-readings', inputs: { history: { type: 'timeseries', irregular: true } },
  async execute({ gpu, inputs }) {
    const series = inputs.history;
    const data = await gpu.mapRows({ inputs: [series.data], cols: 2,
      body: 'return select(x0[col], x0[col] * 2.0, col == 1u);' });
    return { outputs: { scaled: { ...series, data } } };
  },
});
try {
  const result = await engine.run({ algorithm: 'double-readings', collection: sensors });
  console.log(column(result.collection, 'scaled')); // => [[[0,2],[7,4]],[],[[3,8]],[[1,10]]]
} finally { C.unregisterAlgorithm('double-readings'); }
```

#### 62. Return a translated geometry

Add five units to X for every point. The topology stays the same. Compare the original point with the derived point under `properties.compute`.

```ts
const result = await engine.gpgpuPipeline({
  collection: sites, inputs: { location: { type: 'geometry' } },
  async execute({ gpu, inputs }) {
    const g = inputs.location;
    const points = await gpu.mapRows({ inputs: [g.points], cols: 4,
      body: 'return x0[col] + select(0.0, 5.0, col == 0u);' });
    return { outputs: { moved: { ...g, points } } };
  },
});
const first = result.features[0];
console.log([first.geometry.coordinates, first.properties!.compute.moved.coordinates]); // => [[0,0,2],[5,0,2]]
```

### What if the result has a different shape?

A named field in `outputs` still has one value per feature. A matrix in `matrices` belongs to the whole analysis. Declare `targetWidth` when a supervised algorithm expects several numeric target columns. The built-in regression expects one target.

#### 63. Return a matrix with a different row count

The transpose has two rows for four sites. It belongs to the result as a whole.

```ts
C.registerAlgorithm({
  name: 'transpose-sites',
  async execute({ gpu, input }) {
    return { matrices: { table: await gpu.transpose(input) } };
  },
});
try {
  const result = await engine.run({ algorithm: 'transpose-sites', collection: sites, attributes: ['height', 'cost'] });
  const table = result.matrices!.table;
  console.log([table.rows, table.cols, ...table.data]); // => [2,4,2,4,10,12,7,13,31,37]
} finally { C.unregisterAlgorithm('transpose-sites'); }
```

#### 64. Bind two target columns in order

This diagnostic algorithm returns the two targets as a vector so you can inspect the order before implementing a trainer.

```ts
C.registerAlgorithm({
  name: 'inspect-labels', requiresTarget: true, targetWidth: 2,
  async execute({ target }) {
    return { outputs: { labels: { type: 'vector', length: 2, data: target! } } };
  },
});
try {
  const result = await engine.run({ algorithm: 'inspect-labels', collection: sites,
    attributes: ['height'], target: ['cost', 'height'] });
  console.log(result.outputs!.labels); // => [[7,2],[13,4],[31,10],[37,12]]
} finally { C.unregisterAlgorithm('inspect-labels'); }
```

### How do I avoid downloading a large result?

Use `gpu.uploadFields` for a collection. A registered algorithm accepts resident handles as `inputs`. A structured GPGPU call takes its schema as `inputs` and existing buffers as `fields`. Select the final subset with `gpu.readFieldsById` to retain each value’s feature ID.

#### 65. Keep tensors on the GPU and download just one field

A tensor has one flattened row per site. This algorithm returns the tensor and its first value. Only the four scalar values cross back to the CPU.

```ts
const observations = { ...sites, features: sites.features.map(site => ({
  ...site, properties: { ...site.properties, cube: [[[site.properties!.height, 1]], [[2, 3]]] },
})) };
const schema = { cube: { type: 'tensor', shape: [2, 1, 2] } } as const;
C.registerAlgorithm({
  name: 'first-cell', inputs: schema,
  async execute({ gpu, inputs }) {
    const data = await gpu.mapRows({ inputs: [inputs.cube.data], cols: 1, body: 'return x0[0];' });
    return { outputs: { cube: inputs.cube, first: { type: 'scalar', data } } };
  },
});
try {
  await engine.workspace(async gpu => {
    const inputs = await gpu.uploadFields(observations, schema);
    const result = await gpu.run({ algorithm: 'first-cell', inputs });
    const cells = await gpu.readFieldsById({ first: result.outputs!.first });
    console.log([Array.from(cells.values(), cell => cell.first), gpu.readbacks.bytesRead]); // => [[2,4,10,12],16]
  });
} finally { C.unregisterAlgorithm('first-cell'); }
```

#### 66. Pass an algorithm result to a GPGPU program

The algorithm bundles height and cost into a vector per site. The next program extracts the cost from each vector directly on the GPU. Check the read count before downloading the four costs.

```ts
C.registerAlgorithm({
  name: 'site-pair', inputs: ['height', 'cost'],
  async execute({ input }) {
    return { outputs: { pair: { type: 'vector', length: 2, data: input } } };
  },
});
try {
  await engine.workspace(async gpu => {
    const data = { ...sites, features: sites.features.map(site => ({
      ...site, properties: { ...site.properties, values: [site.properties!.height, site.properties!.cost] },
    })) };
    const input = (await gpu.uploadFields(data, { values: { type: 'vector', length: 2 } })).values.data;
    const pairs = await gpu.run({ algorithm: 'site-pair', input });
    const result = await gpu.gpgpuPipeline({
      inputs: { pair: { type: 'vector', length: 2 } }, fields: pairs.outputs!,
      async execute({ gpu, inputs }) {
        const data = await gpu.mapRows({ inputs: [inputs.pair.data], cols: 1, body: 'return x0[1];' });
        return { outputs: { cost: { type: 'scalar', data } } };
      },
    });
    const before = gpu.readbacks.reads;
    const costs = await gpu.readFieldsById(result.outputs);
    console.log([before, Array.from(costs.values(), site => site.cost)]); // => [0,[7,13,31,37]]
  });
} finally { C.unregisterAlgorithm('site-pair'); }
```

See the shape table and memory layout for all field types, including variable sequences and multichannel series.

## What stays on the GPU?

Use `engine.workspace(async gpu => …)` to pass results between operations. `GpuWorkspace.run` is the standalone entry point. The callback owns the buffers.

```text
FeatureCollection → gpu.gpgpuPipeline → gpu.run → gpu.reduce → gpu.read → JavaScript
                   └────────────── GPU matrices ─────────────┘
```

A `GpuMatrix` is a handle with `rows`, `cols` and `kind`. The numbers stay on the device until you read them. Return ordinary values from the callback. A prepared scene can outlive a workspace, while a workspace matrix or local model expires when its callback finishes.

### Keeping results on the GPU

**Is the transfer count always zero?** A standardization followed by a reduction can finish without intermediate reads. During training, K-means reads four bytes after each group of up to four iterations to check convergence. Regression reads four bytes to check rank. Global Moran’s I reads four bytes to reject constant attributes. PCA can fit and project without a readback. Your own callback may read additional data. Inspect `gpu.readbacks` before and after reading a result.

`gpu.run` requests row output by default. Ask for learned buffers with `model: true` or diagnostics with `metrics: true`. With `engine.run` the library builds JavaScript results for you. Both paths call the same registered `execute` function.

#### 53. Pass a feature calculation to an algorithm

The workspace owns the intermediate matrix. Only the final z-scores cross back to JavaScript. A single output column defaults to `value` inside the workspace.

```ts
await engine.workspace(async gpu => {
  const heights = await gpu.gpgpuPipeline({
    collection: sites, variableMapping: { h: 'height' }, wgslBody: 'return 2.0 * h;',
  });
  const scaled = await gpu.run({ algorithm: 'standardize', input: heights.output });
  const before = gpu.readbacks.reads;
  const values = await gpu.readById(scaled.output!);
  console.log([before, gpu.readbacks.bytesRead, ...values.values()]); // => [0,16,-1.212678,-0.727607,0.727607,1.212678]
});
```

#### 54. Fit once and predict on a new matrix

The input and targets use the same sites in opposite orders. Compute aligns them by ID on the GPU. Use `gpu.uploadFields` for both sides of a feature workflow. Regression reads one status word during training to reject dependent predictors. The prediction stays on the GPU until the final read.

```ts
await engine.workspace(async gpu => {
  const heights = { height: { type: 'scalar' } } as const;
  const input = (await gpu.uploadFields(sites, heights)).height.data;
  const otherView = { ...sites, features: sites.features.slice().reverse() };
  const target = (await gpu.uploadFields(otherView, { cost: { type: 'scalar' } })).cost.data;
  const line = await gpu.fit({ algorithm: 'linear-regression', input, target });
  const query = ensureAutkIds<FeatureCollection<Point>>({
    type: 'FeatureCollection', features: [{
      type: 'Feature', properties: { height: 6 }, geometry: { type: 'Point', coordinates: [4, 0, 6] },
    }],
  });
  const next = await line.predict((await gpu.uploadFields(query, heights)).height.data);
  console.log([...(await gpu.readById(next)).values()]); // => [19]
});
```

#### 55. Read just the cluster centers

K-means keeps the first converged centers while finishing a group of updates. Its centroids stay on the GPU until requested. Sorting the two centers makes the example independent of label order.

```ts
await engine.workspace(async gpu => {
  const input = await gpu.upload(new Float32Array([2, 4, 10, 12]));
  const model = await gpu.fit({ algorithm: 'kmeans', input, parameters: { k: 2 } });
  const centers = await gpu.read(model.data.centroids);
  console.log([...centers].sort((a,b) => a-b)); // => [3,11]
});
```

#### 56. Use a summary as a kernel input

Read the range of heights without downloading either extreme separately.

```ts
await engine.workspace(async gpu => {
  const input = await gpu.upload(new Float32Array([2, 4, 10, 12]));
  const { summary } = await gpu.run({ algorithm: 'descriptive-statistics', input });
  const range = await gpu.map({ inputs: [summary!.max, summary!.min],
    rows: 1, cols: 1, body: 'return x0[i] - x1[i];' });
  console.log([...await gpu.read(range)]); // => [10]
});
```

#### 57. Compose class visibility with a numerical reduction

A camera at 20 m above a 10 m square sees a ground fraction of 1/16. Combine the two named classes on the GPU. Their shares should sum to one for each viewpoint.

```ts
await engine.workspace(async gpu => {
  const ground: FeatureCollection = { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: {}, geometry: { type: 'Polygon',
      coordinates: [[[-5,-5],[5,-5],[5,5],[-5,5],[-5,-5]]] },
  }] };
  const eye: FeatureCollection = { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0,0,20] },
  }] };
  const view = await gpu.renderPipeline({
    layers: [{ id: 'ground', type: 'polygons', collection: ground }],
    viewpoints: { collection: eye, sampling: { pitchDeg: -90 } },
    aggregation: { type: 'classes', includeBackground: true }, tileSize: 32,
  });
  const groundShare = await view.classShare('polygons');
  const background = await view.classShare('background');
  const total = await gpu.mapFeatures([groundShare, background], 'return x0 + x1;');
  const byId = await gpu.readById(total);
  console.log([view.classes, ...byId.values()]); // => [["polygons","background"],1]
});
```

### How do I reuse the building blocks of native algorithms?

The built-ins use the same public `GpuWorkspace` you receive in `execute`. You can combine those operations directly or register the combination under a name. Here are the shape and transfer rules.

#### 73. Center new observations with training means

The training heights have a mean of 7. Subtract it from two new heights, then restore them. The mean stays on the GPU throughout both operations.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([2, 4, 10, 12]));
  const { mean } = await gpu.moments(x);
  const next = await gpu.upload(new Float32Array([6, 9]));
  const centered = await gpu.center(next, mean);
  const restored = await gpu.uncenter(centered, mean);
  console.log([...await gpu.read(centered), ...await gpu.read(restored)]); // => [-1,2,6,9]
});
```

#### 74. Find the two nearest sites

Each row is a point on a line. With no reference matrix, each point excludes its own row. The first point at 0 has neighbors at 2 and 5. Their squared distances are 4 and 25.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([0, 2, 5]));
  const ids = await gpu.nearestNeighbors(x, { k: 2 });
  const d2 = await gpu.squaredDistances(x, x, ids);
  console.log([[...await gpu.read(ids)], [...await gpu.read(d2)]]); // => [[1,2,0,2,1,0],[4,25,4,9,9,25]]
});
```

#### 75. Select the two highest scores per row

`topK` returns column indices. Feed them to `gather` to retrieve values. Tied scores keep column order.

```ts
await engine.workspace(async gpu => {
  const scores = await gpu.upload(new Float32Array([2, 9, 4, 8, 8, 1]), 3);
  const ids = await gpu.topK(scores, { k: 2 });
  const best = await gpu.gather(scores, ids, 'columns');
  console.log([[...await gpu.read(ids)], [...await gpu.read(best)]]); // => [[1,2,0,1],[9,4,8,8]]
});
```

#### 76. Solve two least squares problems together

Fit two responses to the same predictor through the origin. The columns of `y` are twice and three times `x`. The solver returns a device flag that you can check before accepting the solution.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([1, 2, 3]));
  const y = await gpu.upload(new Float32Array([2, 3, 4, 6, 6, 9]), 2);
  const fit = await gpu.leastSquares(x, y);
  if ((await gpu.read(fit.rankDeficient))[0]) throw new Error('Dependent predictors');
  console.log([...await gpu.read(fit.coefficients)]); // => [2,3]
});
```

#### 77. Register a nearest neighbor distance algorithm

K-means passes its centers as the reference matrix. This extension searches the observations themselves and returns one squared distance per site. Both use the same neighbor search. The extension also works inside a workspace.

```ts
const algorithm = 'nearest-squared-distance';
C.registerAlgorithm({
  name: algorithm, outputWidth: 1,
  async execute({ gpu, input }) {
    const ids = await gpu.nearestNeighbors(input);
    return { output: await gpu.squaredDistances(input, input, ids) };
  },
});
try {
  const result = await engine.run({
    algorithm, collection: sites, attributes: ['height'], resultField: 'distance2',
  });
  console.log(column(result.collection, 'distance2')); // => [4,4,4,4]
} finally { C.unregisterAlgorithm(algorithm); }
```

### Ordering and spatial search

#### 83. Count categories and find their starting positions

Three sites belong to category 0, one to category 1 and two to category 2. If you grouped them, the first site in category 2 would start at position 4.

```ts
await engine.workspace(async gpu => {
  const categories = await gpu.upload(new Uint32Array([2, 0, 1, 0, 2, 0]));
  const counts = await gpu.histogram(categories, 3);
  const starts = await gpu.scan(counts, { exclusive: true });
  console.log([[...await gpu.read(counts)], [...await gpu.read(starts)]]); // => [[3,1,2],[0,3,4]]
});
```

#### 84. Sort rows or keep the permutation

Each row contains a site ID and a height. Sort by height or ask for the original row positions to reorder another matrix with `gpu.gather`. Equal heights keep their original order.

```ts
await engine.workspace(async gpu => {
  const sites = await gpu.upload([11, 6, 12, 2, 13, 6], 2);
  const sorted = await gpu.sort(sites, { column: 1 });
  const ids = await gpu.argsort(sites, { column: 1 });
  console.log([[...await gpu.read(sorted)], [...await gpu.read(ids)]]); // => [[12,2,11,6,13,6],[1,0,2]]
});
```

#### 85. Keep selected rows

A nonzero flag keeps the corresponding row. An empty selection returns `null`.

```ts
await engine.workspace(async gpu => {
  const values = await gpu.upload([2, 4, 10, 12]);
  const mask = await gpu.upload(new Uint32Array([1, 0, 0, 1]));
  const selected = await gpu.compact(values, mask);
  console.log(selected ? [...await gpu.read(selected)] : []); // => [2,12]
});
```

#### 86. Find every site within a radius

The first two sites are exactly five meters apart. The last site has no neighbors. Row `i` occupies positions from `offsets[i]` up to but excluding `offsets[i+1]`. Equal offsets mean an empty row.

```ts
await engine.workspace(async gpu => {
  const points = await gpu.upload([0, 0, 3, 4, 12, 0], 2);
  const { offsets, indices } = await gpu.radiusNeighbors(points, { radius: 5 });
  const ids = indices ? [...await gpu.read(indices)] : [];
  console.log([[...await gpu.read(offsets)], ids]); // => [[0,1,2,2],[1,0]]
});
```

#### 87. Reuse a point index

Use `gpu.nearestNeighbors(points, { k: 1 })` for a single search. Prepare an index when the reference points stay fixed across queries. Here each site first finds its closest other site. A new location then finds the sites within two meters. The workspace releases the index automatically.

```ts
await engine.workspace(async gpu => {
  const points = await gpu.upload([0, 0, 3, 0, 8, 0], 2);
  const index = await gpu.spatialIndex(points);
  const nearest = await index.nearestNeighbors({ k: 1 });
  const queries = await gpu.upload([7, 0], 2);
  const nearby = await index.radiusNeighbors({ queries, radius: 2 });
  const ids = nearby.indices ? [...await gpu.read(nearby.indices)] : [];
  console.log([[...await gpu.read(nearest)], ids]); // => [[1,0,1],[2]]
});
```

### GPU workspaces

Use `gpu.map` for one returned value per output cell. Use `gpu.reduce` to combine rows, or `gpu.scatter` when many rows update the same destination. A group can be a fixed list of rows or a label computed by a prior GPU operation.

#### 36. Upload, map, release and read

The kernel sees the flat index `i`, its `row` and `col`, and input arrays `x0`, `x1` and so on. Release large temporaries after their last use.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([2,3,4]));
  const squares = await gpu.map({
    inputs: [x], rows: x.rows, cols: 1, body: 'return x0[i] * x0[i];',
  });
  gpu.release(x);
  console.log([...await gpu.read(squares)]); // => [4,9,16]
});
```

#### 37. Transpose and multiply matrices

The second argument to `upload` sets the column count. The first row of A is [1, 2] and the second is [3, 4]. The diagonal of A × Aᵀ contains the squared row lengths.

```ts
await engine.workspace(async gpu => {
  const a = await gpu.upload(new Float32Array([1,2,3,4]), 2);
  const product = await gpu.multiply(a, await gpu.transpose(a));
  console.log([...await gpu.read(product)]); // => [5,11,11,25]
});
```

#### 38. Reduce columns independently

The seven operations in example 13 also work on matrices. These columns have means 3 and 15.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([2,10,4,20]), 2);
  const means = await gpu.reduce(x, 'mean');
  console.log([...await gpu.read(means)]); // => [3,15]
});
```

#### 39. Reduce fixed groups of row indices

Offsets split the member list into [0, 2] and [1, 2]. Row 2 contributes to both groups. These integer indices refer to matrix rows.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([2,4,10]));
  const offsets = await gpu.upload(new Uint32Array([0,2,4]));
  const members = await gpu.upload(new Uint32Array([0,2,1,2]));
  const sums = await gpu.reduce(x, 'sum', { offsets, members });
  console.log([...await gpu.read(sums)]); // => [12,14]
});
```

#### 40. Compute group labels on the GPU

The threshold assigns rows to groups 0 and 1. Group 2 has no rows, so it keeps its fallback value. This is useful for retaining an empty cluster's previous center.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([2,4,10]));
  const labels = await gpu.map({ inputs: [x], rows: 3, cols: 1, kind: 'u32',
    body: 'return select(0u, 1u, x0[row] > 5.0);' });
  const fallback = await gpu.upload(new Float32Array([0,0,-1]));
  const means = await gpu.reduce(x, 'mean', { labels, count: 3, fallback });
  console.log([...await gpu.read(means)]); // => [3,10,-1]
});
```

#### 41. Scatter votes into a histogram

`zeros` creates a cleared destination. `atomicAdd` lets several rows update the same bin safely.

```ts
await engine.workspace(async gpu => {
  const votes = await gpu.upload(new Uint32Array([1,0,1,1]));
  const bins = await gpu.zeros(2, 1, 'u32');
  await gpu.scatter({ inputs: [votes], outputs: [bins], rows: 4,
    body: 'atomicAdd(&out0[x0[row]], 1u);' });
  console.log([...await gpu.read(bins)]); // => [1,3]
});
```

#### 42. Count runs from ordinary or packed masks

One receiver has two possible states. The sequence reads on, on, off, break, on. A break resets the ongoing run. Use `reduceRuns` for byte masks in JavaScript or `orderedRuns` for packed GPU rows. In the latter, the least significant bit represents sample zero. The four outputs are count, prefix, longest run and suffix.

```ts
const masks = [new Uint8Array([1]), new Uint8Array([0])];
const order = [0,0,1,-1,0];
const r = await engine.reduceRuns(masks, order);
await engine.workspace(async gpu => {
  const bits = await gpu.upload(new Uint32Array([0b01]));
  const sequence = await gpu.upload(Uint32Array.from(order)); // -1 becomes 0xffffffff
  const runs = await gpu.orderedRuns(bits, sequence);
  console.log([r.count[0], r.longestRun[0], [...await gpu.read(runs)]]); // => [3,2,[3,2,2,1]]
});
```

### When do I need a complete shader?

Start with `map`. Use `dispatch` when the shader needs its own workgroup layout, or `pass` for existing bindings. Example 52 shows the lower-level `GpuPipeline` base class used by the standalone engines.

#### 43. Dispatch a complete shader

Use `dispatch` for a custom workgroup layout. Compute allocates the last binding for the result. Here one workgroup contains two invocations.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([3,5]));
  const out = await gpu.dispatch({ inputs: [x], rows: 2, cols: 1, workgroups: 1, shader: `
    @group(0) @binding(0) var<storage,read> a: array<f32>;
    @group(0) @binding(1) var<storage,read_write> b: array<f32>;
    @compute @workgroup_size(2) fn main(@builtin(local_invocation_index) i:u32) {
      b[i] = a[i] + 1.0;
    }` });
  console.log([...await gpu.read(out)]); // => [4,6]
});
```

#### 44. Run a named pass on an existing buffer

Use `pass` when you already have all bindings. This kernel increments one value in place.

```ts
await engine.workspace(async gpu => {
  const counter = await gpu.zeros(1, 1, 'u32');
  await gpu.pass({ bindings: [counter], workgroups: 1, entryPoint: 'increment', shader: `
    @group(0) @binding(0) var<storage,read_write> n: array<u32>;
    @compute @workgroup_size(1) fn increment() { n[0] += 1u; }` });
  console.log([...await gpu.read(counter)]); // => [1]
});
```

#### 52. Extend the low-level pipeline

For custom WebGPU commands, subclass `GpuPipeline`. Its protected helpers acquire the shared device, align byte sizes, create buffers, check GPU errors and copy data back. This example copies one integer. In ordinary numeric code, example 36 handles this lifecycle for you.

```ts
class CopyOne extends C.GpuPipeline {
  async run(value: number) {
    const device = await this.getDevice();
    const bytes = this.alignTo(4, 4);
    const src = this.createBuffer(device, bytes, GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
      new Uint32Array([value]));
    const dst = this.createStagingBuffer(device, bytes);
    try {
      await this.submitInErrorScopes(device, 'copy', () => {
        const commands = device.createCommandEncoder();
        commands.copyBufferToBuffer(src, 0, dst, 0, bytes);
        device.queue.submit([commands.finish()]);
      });
      return (await this.mapReadBuffer(dst, Uint32Array))[0];
    } finally { src.destroy(); dst.destroy(); }
  }
}
console.log(await new CopyOne().run(42)); // => 42
```

### How do I cancel work?

#### 51. Cancel work and recognize the error

A UI can abort an obsolete request when a selection changes. Cancel before starting here to make the result deterministic. Already submitted GPU commands can still finish. A signal also works with fitted models, workspaces and prepared scene queries.

```ts
const controller = new AbortController();
controller.abort();
try {
  await engine.run({ algorithm: 'standardize', collection: sites,
    attributes: ['height'], signal: controller.signal });
} catch (error) {
  if (!(error instanceof DOMException) || error.name !== 'AbortError') throw error;
  console.log(error.name); // => "AbortError"
}
```

## How much of the scene is visible?

Choose the measurement before the shader. For a camera, `engine.renderPipeline` and `new ComputeRender().run` return measurements per viewpoint. For a set of receivers facing a direction, `engine.prepareRender` creates a reusable depth scene.

| Question | Measurement | Example |
| --- | --- | --- |
| How much of the image is sky or buildings? | Pixel share per class | 20 |
| How often does a building appear? | Samples containing at least one visible pixel divided by all samples | 21 |
| How much space does that building occupy? | Visible object pixels divided by all tile pixels across samples | 22 |
| Was a particular point blocked from a given direction? | Per-receiver depth comparison | 25 |

**The same building can be visible 100% of the time and cover just 6.25% of the image.** Examples 21 and 22 use the same camera. One counts views. The other counts pixels.

### Cameras and visibility

A camera at 50 m looks down at a square building with a 20 m side and a 10 m roof. At a distance of 40 m and a 90° field of view, the image spans 80 m. The roof fills one quarter of its width and one sixteenth of its area. All coordinates are in the same local meter frame.

```ts
const buildings = ensureAutkIds({ type: 'FeatureCollection', features: [{
  type: 'Feature', autkId: 21, properties: { height: 10, name: 'Hall' },
  geometry: { type: 'Polygon', coordinates: [[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]] },
}] });
const eye: FeatureCollection<Point> = { type: 'FeatureCollection', features: [{
  type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0,0,50] },
}] };
const layer: C.RenderLayer = { id: 'city', type: 'buildings', collection: buildings };
const view = {
  layers: [layer], tileSize: 32, coordinateOrigin: [0,0] as [number,number],
  viewpoints: { collection: eye, strategy: { type: 'centroid' as const }, sampling: { pitchDeg: -90 } },
  camera: { fov: 90, clip: { near: 1, far: 100 } },
};
```

#### 19. Generate camera origins, directions and matrices

Four directions at each origin produce four 4×4 matrices. The final three arguments are field of view, near plane and far plane.

```ts
const origins = C.generateViewOrigins(eye);
const samples = C.expandCameraSamples(origins, { directions: 4, azimuthOffsetDeg: 45, pitchDeg: -30 });
const matrices = C.buildCameraMatrices(samples, [0,0], 90, 1, 100);
console.log([origins.length, samples.length, matrices.length]); // => [1,4,64]
```

#### 20. Measure pixel shares by class

The background bucket counts pixels that saw no geometry. Its interpretation depends on the camera.

```ts
const out = await engine.renderPipeline({
  ...view, aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'empty' },
});
const { buildings: roof, empty } = column(out, 'render')[0].classes;
console.log([roof, empty]); // => [0.0625,0.9375]
```

#### 21. Measure object visibility

Use the layer ID and session ID to find the object. A sample counts as a hit if any pixel saw the object.

```ts
const out = await new C.ComputeRender().run({ ...view, aggregation: { type: 'objects' } });
const objects: Record<string, C.RenderObjectMetric> = column(out, 'render')[0].objects;
const [hall] = Object.values(objects);
console.log([hall.layerId, hall.autkId, hall.sampleRatio]); // => ["city",21,1]
```

#### 22. Count visible pixels and choose an object key

The building appears in the only sample but occupies just 64 of its 1,024 pixels.

```ts
const out = await engine.renderPipeline({
  ...view, layers: [{ ...layer, objectIdProperty: 'name', buildingHeightScale: 1 }],
  aggregation: { type: 'objects', coverage: 'tile-pixels' },
});
const objects: Record<string, C.RenderObjectMetric> = column(out, 'render')[0].objects;
const [hall] = Object.values(objects);
const c = hall.coverage!;
console.log([hall.objectId, hall.autkId, c.visiblePixels, c.totalPixels, c.fraction]); // => ["Hall",21,64,1024,0.0625]
```

#### 23. Generate viewpoints at building windows

Each window has a new session ID. The parent ID links it to its building. Each window samples three outward directions.

```ts
const out = await engine.renderPipeline({
  ...view, viewpoints: { collection: buildings, strategy: { type: 'building-windows', floors: 2 } },
  aggregation: { type: 'classes' },
});
const windowRow = out.features[0].properties!;
console.log([windowRow.sourceAutkId, windowRow.compute.render.sampleCount]); // => [21,3]
```

#### 24. Render flat layers and lines

Here each role uses the same footprint or centerline in a separate pass. Specify a semantic role when its meaning matters. A simple polygon or polyline can also be inferred from its geometry.

```ts
const line: FeatureCollection = { type: 'FeatureCollection', features: [{
  type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-10,0],[10,0]] },
}] };
const visible = [];
for (const type of ['polygons','surface','water','parks','roads','polylines'] as const) {
  const collection = type === 'roads' || type === 'polylines' ? line : buildings;
  const out = await engine.renderPipeline({
    ...view, layers: [{ id: 'test', type, collection, polylinesWidth: 8 }],
    aggregation: { type: 'classes' },
  });
  visible.push(column(out, 'render')[0].classes[type] > 0);
}
console.log(visible); // => [true,true,true,true,true,true]
```

### Directional rendering

Use depth sampling to test many receivers. A depth value is sampled at a raster location. Thin objects, near-contact surfaces and steep projections can disagree with geometric intersections. Compare the Manhattan measurements before using these masks for individual roofs.

A horizontal triangle floats one meter above the first point. The second point is well outside it. Directions point from the receiver toward the source. Reuse a prepared scene across calls and dispose of it when finished.

```ts
const mesh = { positions: new Float32Array([-1,-1,1, 1,-1,1, 0,1,1]) };
const receivers = new Float32Array([0,0,0, 3,0,0]);
const up: C.Vector3 = [0,0,1];
const down: C.Vector3 = [0,0,-1];
```

#### 25. Test one direction

One byte per receiver tells you whether it is blocked. The bias is a distance in meters.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const out = await scene.run({
    sampling: { type: 'directions', directions: [up] }, resolution: 64, biasMeters: 0.01,
  });
  console.log([...out.blocked!]); // => [1,0]
} finally { await scene.dispose(); }
```

#### 26. Include surface orientation

Supplying a downward normal for the second point marks it as facing away from the source, even in open space.

```ts
const scene = await engine.prepareRender({ mesh, receivers, normals: new Float32Array([...up, ...down]) });
try {
  const out = await scene.run({ sampling: { type: 'directions', directions: [up] } });
  console.log([...out.blocked!]); // => [1,1]
} finally { await scene.dispose(); }
```

#### 27. Track masks and uninterrupted runs across batches

The first receiver sees the sequence 1, 1, 0, 1. Count is 3, the initial run is 2, the longest run is 2 and the final run is 1.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const r = await scene.run({
    sampling: { type: 'directions', directions: [up,up,down,up] },
    resolution: 64, maxSlicesPerBatch: 1, output: 'masks',
  });
  console.log([r.masks!.map(m => m[0]),r.count[0],r.prefix[0],r.longestRun[0],r.suffix[0]]); // => [[1,1,0,1],3,2,2,1]
} finally { await scene.dispose(); }
```

#### 28. Interpolate an interval on one projection plane

The default includes the end direction. Use `includeEnd: false` to reserve the endpoint for the next interval. All four directions still intersect the triangle.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const r = await scene.run({
    sampling: { type: 'directional-interval', start: up, end: [0.1,0,1], samples: 4, includeEnd: false },
  });
  console.log([...r.count]); // => [4,0]
} finally { await scene.dispose(); }
```

#### 29. Apply a projective transform

A column-major 3×3 matrix warps the fitted XY plane. Supply a constant matrix or a function. Here the second slice moves entirely out of view.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const r = await scene.run({
    sampling: { type: 'directions', directions: [up,up] },
    projection: ({ index }) => [0.7,0,0.1, 0,0.7,0, 3*index,0,1],
  });
  console.log([...r.count]); // => [1,0]
} finally { await scene.dispose(); }
```

## What blocks a ray?

Use `engine.raycastPipeline` for one query. For many queries against the same geometry, call `engine.prepareRaycast` once and dispose of the scene after the last query. The standalone equivalent is `new ComputeRaycast().prepare`.

| Question | Query | What to inspect |
| --- | --- | --- |
| Is anything in the way? | `any` | A hit or a miss. Traversal can stop at the first intersection encountered. |
| What is the nearest obstruction? | `closest` | The nearest distance and owner |
| Which objects obstruct this direction? | `all` with `distinctBy: 'feature'` | Hits ordered by distance and a truncation flag |

A building may contain many triangles. In example 32, one ray intersects three triangles but only two owners. A bounded list with `truncated[row]` set is incomplete. Increase the limit and retry before reporting an exhaustive attribution.

### Ray queries

Three triangles sit at heights 1, 2 and 3. The first two belong to the same feature. The two rays start underneath and outside the stack respectively. Packed positions use local coordinates.

```ts
const triangles: C.RayMesh = {
  positions: new Float32Array([1,2,3].flatMap(z => [-1,-1,z, 1,-1,z, 0,1,z])),
  ownerIndices: new Uint32Array([7,7,9]), partIndices: new Uint32Array([0,1,0]),
};
const origins = new Float32Array([0,0,0, 3,0,0]);
const sampling = { type: 'direction', direction: [0,0,1] } as const;
```

#### 30. Ask whether any object blocks a ray

Use `raycastPipeline` for a single query. The engine releases its temporary scene automatically. Use `any` for a yes or no question. The first intersection found by traversal need not be the nearest one.

```ts
const r = await engine.raycastPipeline({
  mesh: triangles, origins, sampling, query: { type: 'any' },
});
console.log([...r.counts]); // => [1,0]
```

#### 31. Find the closest hit in a distance range

For repeated queries, prepare once and dispose after the last call. Skip the first triangle here. The hit also exposes its position, geometric normal and original triangle index.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const r = await scene.run({ origins, sampling, minDistance: 1.5, maxDistance: 2.5,
    query: { type: 'closest' } });
  const hit = r.hit(0)!;
  console.log([hit.distance, hit.ownerIndex, hit.partIndex, hit.triangleIndex, hit.normal[2]]); // => [2,7,1,1,1]
} finally { await scene.dispose(); }
```

#### 32. Keep multiple hits and detect truncation

The triangle query hits its limit at two. The feature query keeps the nearest hit per owner and reaches feature 9. Always inspect truncation before treating a result as complete.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const all = await scene.run({ origins, sampling, query: { type: 'all', maxHits: 2 } });
  const owners = await scene.run({ origins, sampling,
    query: { type: 'all', maxHits: 2, distinctBy: 'feature' } });
  console.log([all.truncated[0], all.hit(0,1)!.distance, owners.truncated[0], owners.hit(0,1)!.distance]); // => [1,2,0,3]
} finally { await scene.dispose(); }
```

#### 33. Stop at a target point

The segment ends halfway to the first triangle.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const r = await scene.run({ origins, query: { type: 'any' },
    sampling: { type: 'target', target: [0,0,0.5] } });
  console.log([...r.counts]); // => [0,0]
} finally { await scene.dispose(); }
```

#### 34. Evaluate several directions and customize the hit value

The result has one row per origin and direction, ordered by origin first. Return the hit height or −1 for a miss.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const r = await scene.run({
    origins, query: { type: 'closest' },
    sampling: { type: 'directions', directions: [[0,0,1],[0,0,-1]] },
    wgslBody: 'return select(-1.0, hit.position.z, hit.found);',
  });
  console.log([[...r.blockedCounts], [...r.values]]); // => [[1,0],[1,-1,-1,-1]]
} finally { await scene.dispose(); }
```

#### 35. Identify the blocker from GeoJSON

A polygon on the ground has ID 88. A point directly above it has ID 77. The query preserves the observer's ID and reports the blocker separately.

```ts
const park = ensureAutkIds({ type: 'FeatureCollection', features: [{
  type: 'Feature', autkId: 88, properties: {}, geometry: { type: 'Polygon',
    coordinates: [[[99,99],[101,99],[101,101],[99,101],[99,99]]] },
}] });
const observers = ensureAutkIds({ type: 'FeatureCollection', features: [{
  type: 'Feature', autkId: 77, properties: {}, geometry: { type: 'Point', coordinates: [100,100,5] },
}] });
const r = await engine.raycastPipeline({
  coordinateOrigin: [100,100], layers: [{ id: 'green', type: 'parks', collection: park }],
  origins: observers, query: { type: 'closest' }, sampling: { type: 'direction', direction: [0,0,-1] },
});
const [observer] = observers.features;
const blocker = r.hitById(observer.autkId);
console.log([observer.autkId, blocker?.autkId, blocker?.layerId]); // => [77,88,"green"]
```

## How do I implement a research method?

Start with a question from Shadows. **Which surfaces visible to the camera would be shaded from this direction, and which objects block them?** The same camera pixels can feed two different operations.

```text
gpu.renderPipeline → visible positions and validity mask
                     ├── prepareRender  → blocked samples and continuous runs
                     └── prepareRaycast → hit distances and blocker identities
```

The application chooses the camera, solar directions, receiver domain, time order and attribution rule. Compute prepares geometry, runs the GPU operations and manages temporary buffers. The application can supply WGSL for a research-specific projection or reduction.

### Combining pipelines

An indexed square fills a 2 × 2 camera image. A second square sits above it. Both use the same local coordinates. The identity camera makes the first square's depth equal to its Z coordinate. A real view can use a matrix from example 19.

```ts
function square(z: number): C.RayMesh {
  return {
    positions: new Float32Array([-1,-1,z, 1,-1,z, 1,1,z, -1,1,z]),
    indices: new Uint32Array([0,1,2, 0,2,3]), ownerIndices: new Uint32Array([0,0]),
  };
}
const view = { width: 2, height: 2, camera: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] };
const up: C.Vector3 = [0,0,1];
```

#### 45. Read the visible surface at each pixel

Request just the channels you need. Rows start at the upper left. Use validity to distinguish the background from feature zero. For feature layers, request `output: ['feature']` and call `p.featureAt(i)`. For a GPU result, use `await p.readFeatures()`. The raw mesh below uses local mesh indices.

```ts
const p = await engine.renderPipeline({
  mesh: square(0.25), ...view,
  output: ['position', 'normal', 'depth', 'featureId', 'valid'],
});
const [x, y, z] = p.position;
console.log([x,y,z,p.normal[2],p.depth[0],p.featureId[0],p.valid[0]]); // => [-0.5,0.5,0.25,1,0.25,0,1]
```

#### 46. Use camera pixels as directional receivers

Keep positions and normals on the device. Bounds tell the renderer how to fit the projection. Only the four final counts come back to JavaScript.

```ts
const depth = await engine.prepareRender({ mesh: square(0.75) });
try {
  await engine.workspace(async gpu => {
    const p = await gpu.renderPipeline({
      mesh: square(0.25), ...view, output: ['position', 'normal', 'valid'],
    });
    const runs = await depth.runGpu(gpu, {
      receivers: { positions: p.position, normals: p.normal, valid: p.valid, bounds: [[-1,-1,0],[1,1,1]] },
      sampling: { type: 'directions', directions: [up] }, resolution: 32,
    });
    const counts = await gpu.map({ inputs: [runs], rows: runs.rows, cols: 1, kind: 'u32',
      body: 'return x0[row * 4u];' });
    console.log([...await gpu.read(counts)]); // => [1,1,1,1]
  });
} finally { await depth.dispose(); }
```

#### 47. Trace camera rays and count hits by owner

Use `runGpu` for a matrix of hit records. A closest-hit row has six words, with distance bits at offset 4. Use `scatter` instead when only an aggregate matters. This example runs both alternatives for comparison.

```ts
const rays = await engine.prepareRaycast({ mesh: square(0.75) });
try {
  await engine.workspace(async gpu => {
    const p = await gpu.renderPipeline({
      mesh: square(0.25), ...view, output: ['position', 'valid'],
    });
    const options = { origins: p.position, valid: p.valid, query: { type: 'closest' },
      sampling: { type: 'direction', direction: up } } as const;
    const hits = await rays.runGpu(gpu, options);
    const distances = await gpu.map({ inputs: [hits], rows: hits.rows, cols: 1,
      body: 'return bitcast<f32>(x0[row*6u+4u]);' });
    const totals = await gpu.zeros(1, 1, 'u32');
    await rays.scatter(gpu, options, { inputs: [], outputs: [totals],
      body: 'atomicAdd(&out0[ownerIndex], 1u);' });
    console.log([[...await gpu.read(distances)], (await gpu.read(totals))[0]]); // => [[0.5,0.5,0.5,0.5],4]
  });
} finally { await rays.dispose(); }
```

#### 72. Combine two render passes in one workspace

Reuse the square across two views. Translating clip-space Z by 0.25 increases every depth value by 0.25 in this orthographic example. Both depth images and the difference image stay in GPU memory. Only the mean reaches JavaScript.

```ts
const scene = await engine.prepareRender({ mode: 'pixels', mesh: square(0.25) });
try {
  await engine.workspace(async gpu => {
    const shifted = [...view.camera];
    shifted[14] = 0.25;
    const a = await scene.runGpu(gpu, { ...view, output: ['depth'] });
    const b = await scene.runGpu(gpu, { ...view, camera: shifted, output: ['depth'] });
    const delta = await gpu.map({
      inputs: [a.depth, b.depth], rows: a.depth.rows, cols: 1,
      body: 'return x1[i] - x0[i];',
    });
    const mean = await gpu.reduce(delta, 'mean');
    console.log((await gpu.read(mean))[0]); // => 0.25
  });
} finally { await scene.dispose(); }
```

### Why do the application and the library have different jobs?

| Application | Compute supplies | The application decides |
| --- | --- | --- |
| [Urbane](../usecases/src/urbane/src/compute-impact.ts) | Class shares, object visibility and optional pixel coverage | Which observers to compare, which scene is the baseline and how to weight each indicator |
| [Shadows](../usecases/src/shadows/README.md) | Reusable depth scenes, ray hits, packed masks, reductions and ordered runs | Solar model, time windows, direction graph, clustering, attribution and interpretation of uncertainty |

For Urbane, keep potential occluders in the scene even if they are outside the set of objects being scored. A building that appears in 40 of 288 samples can occupy only 0.363% of all pixels.

For Shadows, a hit identifies an obstruction on the modeled mesh. Crediting the nearest building or every blocker is a scientific choice. The [forward adapter](../usecases/src/shadows/src/compute-forward.ts) and [inverse adapter](../usecases/src/shadows/src/compute-inverse.ts) are experimental. See the [validation limits](../usecases/src/shadows/README.md) before interpreting those results.

### How do I check my implementation?

1. Use a fixture with a known answer. The square above gives four valid pixels. The [viewport test](../usecases/test/vitest/browser/integration/shadows/shadow-profiler-viewport.webgpu.ts) uses a moving shadow boundary.
2. Check an independent reference. Compare depths and CPU rays for ground, roofs and facades separately.
3. Keep the same input population, coordinate origin, camera and timeline across methods. Compare counts, continuous runs and truncation before interpreting a performance difference.
