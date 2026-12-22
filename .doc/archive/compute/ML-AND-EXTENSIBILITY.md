# How do algorithms work?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [API reference](REFERENCE.md)

Run `node autk-compute/test/run-examples.mjs --source 01` from the repository root for a complete example. Replace `01` with any number below.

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
| `multi-source-shortest-path` | Minimum cost from any marked source | `result.matrices!.predecessor` |

A single `run` can return a learned model and the results of applying it. Use `fit` when the model alone is enough. Descriptive statistics and global Moran’s I summarize a dataset and have no prediction step.

## How can I inspect the registry?

`engine.listAlgorithms()` and `C.listAlgorithms()` inspect the same registry. The standalone functions also let you check a name with `hasRegisteredAlgorithm` and fetch one definition with `registeredAlgorithm`. Engines sharing a module see the same registrations.

### 58. Inspect the shared algorithm registry

Each call returns a fresh list. Inspect a definition to discover its input names and output width without running it.

```ts
const names = engine.listAlgorithms().map(def => def.name);
const kmeans = C.listAlgorithms().find(def => def.name === 'kmeans');
console.log([names.includes('kmeans'), kmeans?.outputWidth]); // => [true,1]
```

## Built-in algorithms

**Does the engine call my algorithm once per feature?** The engine calls `execute` once with all the observations. With `attributes: ['height', 'cost']`, the four sites in the [setup](EXAMPLES.md#shared-setup) produce the following row-major `input`.

```text
             height   cost
site 11         2       7
site 12         4      13
site 13        10      31
site 14        12      37
```

A kernel inside `execute` can work per cell, compare rows or reduce a column. Standardizing site 11 requires the mean and deviation of the entire training column. This explains how the same API can return one value per feature or summarize all features.

### 01. Describe one column

The mean is 7. Variance uses the full population, so the squared deviations sum to 68 and divide by 4.

```ts
const result = await engine.run({
  algorithm: 'descriptive-statistics', collection: sites, attributes: ['height'],
});
const s = result.statistics!.height;
console.log([s.count, s.min, s.max, s.mean, s.variance, s.standardDeviation]); // => [4,2,12,7,17,4.123106]
```

### 02. Standardize two columns

A z-score measures distance from the mean in standard deviations. Cost equals three times height plus one, so both columns produce the same z-scores.

```ts
const result = await engine.run({
  algorithm: 'standardize', collection: sites, attributes: ['height', 'cost'],
  outputColumns: ['zHeight', 'zCost'],
});
console.log(column(result.collection, 'zHeight')); // => [-1.212678,-0.727607,0.727607,1.212678]
```

### 03. Cluster observations with K-means

Check which rows belong together. Cluster numbers can swap meaning. Inertia is the sum of squared distances to the assigned centers.

```ts
const result = await engine.run({
  algorithm: 'kmeans', collection: sites, attributes: ['height'], resultField: 'cluster',
  parameters: { k: 2, seed: 42, maxIterations: 20, tolerance: 0.0001 },
});
const [a,b,c,d] = column(result.collection, 'cluster');
console.log([a === b, c === d, a !== c, result.metrics.inertia]); // => [true,true,true,4]
```

### 04. Fit a line and inspect its error

The synthetic data follows a perfect line. Real applications should also evaluate predictions on held-out data.

```ts
const result = await engine.run({
  algorithm: 'linear-regression', collection: sites, attributes: ['height'],
  target: 'cost', resultField: 'estimate',
});
const { coefficients, intercept } = result.model!.data;
console.log([coefficients[0], intercept[0], result.metrics.rmse, result.metrics.rSquared]); // => [3,1,0,1]
```

## Projection and spatial autocorrelation

### 78. Project two attributes onto one principal component

In the [shared data](EXAMPLES.md#shared-setup), cost is three times height plus one. The points lie on a line. One component explains all the variance. PCA centers each column. Prepend `standardize` in a pipeline if the units should have equal influence.

```ts
const result = await engine.run({
  algorithm: 'pca', collection: sites, attributes: ['height', 'cost'],
  parameters: { components: 1 },
});
const share = result.model!.data.explainedVarianceRatio[0];
console.log([share, ...column(result.collection, 'pc1')]); // => [1,-15.811388,-9.486833,9.486833,15.811388]
```

### 79. Inspect the covariance eigenvalues

The three rows are (1, 2), (2, 4) and (3, 6). Their sample covariance matrix has rows (1, 2) and (2, 4). Read just its eigenvalues.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([1,2, 2,4, 3,6]), 2);
  const covariance = await gpu.covariance(x);
  const { values } = await gpu.symmetricEigen(covariance);
  console.log([...await gpu.read(values)]); // => [5,0]
});
```

### 80. Measure global spatial autocorrelation

Use the closest other point in the XY plane. The two middle sites each have a tie, resolved by the lower row index. The positive result means nearby heights tend to fall on the same side of the mean. This statistic alone gives no significance test.

```ts
const result = await engine.run({
  algorithm: 'moran-i', collection: sites,
  attributes: ['height'], weights: { k: 1 },
});
console.log(result.metrics.moranI); // => 0.529412
```

### 81. Define neighbors by feature identity

The four sites form a chain. Use session `autkId` values for the keys and neighbors. Here every directed link has weight one. With the default row normalization, each interior site's two neighbors get weight 0.5 each.

```ts
const neighbors = new Map([[11,[12]], [12,[11,13]], [13,[12,14]], [14,[13]]]);
const result = await engine.run({
  algorithm: 'moran-i', collection: sites, attributes: ['height'],
  weights: { neighbors, normalization: 'none' },
});
console.log(result.metrics.moranI); // => 0.411765
```

### 82. Reuse a neighborhood for several attributes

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

## Neighbors and density

### 88. Predict a cost from nearby observations

Fit on the four [example sites](EXAMPLES.md#shared-setup). For a new height of 3, the two closest training heights are 2 and 4. Their costs are 7 and 13, so the prediction is 10.

```ts
const model = await engine.fit({
  algorithm: 'knn-regression', collection: sites, attributes: ['height'],
  target: 'cost', parameters: { k: 2 }, resultField: 'estimate',
});
const query = { ...sites, features: [{ ...sites.features[0], properties: { height: 3 } }] };
console.log(column(await model.predict(query), 'estimate')); // => [10]
```

### 89. Classify a new observation by vote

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

### 90. Find clusters and noise with DBSCAN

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

### 91. Apply two reductions to one neighbor search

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

### 92. Count neighbors and label connected groups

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

## How do I register an algorithm?

Suppose you need height squared. For a one-off calculation, [pass a formula to GPGPU](GPGPU-FEATURE-SETS.md#07-multiply-each-height-by-a-shared-scalar) with `wgslBody: 'return h * h;'`. To expose the calculation under a name, describe it once and register it.

| Piece | Role |
| --- | --- |
| `AlgorithmDefinition` | A TypeScript type. It describes an object with a name, optional input and output rules, and an `execute` callback. |
| `checkAlgorithm(def)` | Checks the declaration without adding it. Registration also performs this check. |
| `registerAlgorithm(def)` | Installs the definition in the module registry. Duplicate names are rejected. |
| `engine.run({ algorithm: def.name, … })` | Binds actual data, calls the definition and delivers its results. |

**Do I need two implementations for CPU and GPU results?** Write one `execute` callback. `engine.run` packs the features and reads back the requested values. `gpu.run` passes the same callback device buffers and returns handles. A caller can then [choose which fields to download](FIELDS.md#65-keep-tensors-on-the-gpu-and-download-just-one-field).

### 48. Check, register, inspect and remove an algorithm

The definition calls its input `value`. The caller binds it to `height`. To square costs instead, change the binding to `{ value: 'cost' }`. The shader and registration stay the same.

```ts
const square: C.AlgorithmDefinition = {
  name: 'demo-square', inputs: ['value'], outputWidth: 1,
  defaultColumns: () => ['squared'],
  async execute({ gpu, input }) {
    const output = await gpu.map({ inputs: [input], rows: input.rows, cols: 1,
      body: 'return x0[row] * x0[row];' });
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

## How does execute learn or compose operations?

Read `input` for a dense matrix or [`inputs` for named fields](FIELDS.md). The engine passes the target during supervised training. On replay, look for `fitted` or `gpuFitted` before doing any training. Each registration here is removed after its example. Keep it registered if you plan to load a model later.

### 49. Teach a custom model to learn a baseline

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
    const output = await gpu.map({ inputs: [mean], rows: input.rows, cols: 1, body: 'return x0[0];' });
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

### 50. Compose two algorithms in one workspace

Standardize the columns and pass the GPU result straight into K-means. This recipe returns labels for the current data. For predictions on new data, [fit both stages together](MODELS.md#67-train-a-scaler-and-a-clustering-model-together).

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

**Next** · [Fit, save and restore a pipeline](MODELS.md) · [Study a nearest-centroid classifier](../../../autk-compute/test/algorithms/classifier.webgpu.ts)

## Random samples and spatial inference

### 93. Reproduce a sequence of uniform samples

The same seed and stream reproduce the same column. Change `stream` for another sequence. Results stay on the GPU until you call `read`.

```ts
await engine.workspace(async gpu => {
  const samples = await gpu.random(3, { seed: 73 });
  console.log([...await gpu.read(samples)]); // => [0.08515018,0.02187723,0.78384596]
});
```

### 94. Shuffle rows without replacement

A permutation contains row indices. Reuse the same order for features and targets to keep observations paired.

```ts
await engine.workspace(async gpu => {
  const values = await gpu.upload([10, 20, 30, 40]);
  const order = await gpu.permutation(4, { seed: 73 });
  const shuffled = await gpu.gather(values, order);
  console.log([...await gpu.read(shuffled)]); // => [40,20,30,10]
});
```

### 95. Weight neighboring observations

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

### 96. Test positive spatial autocorrelation

Connect four sites in a chain. Keep the links fixed and randomly reassign the values. How often is the shuffled statistic at least as high as the observed one?

```ts
const collection = {
  ...sites,
  features: sites.features.map((f, i) => ({ ...f, properties: { value: i + 1 } })),
};
const neighbors = new Map([[11, [12]], [12, [11, 13]], [13, [12, 14]], [14, [13]]]);
const result = await engine.run({
  algorithm: 'moran-i', collection, attributes: ['value'], weights: { neighbors },
  parameters: { permutations: 999, seed: 73, alternative: 'greater' },
});
console.log([result.metrics.moranI, result.metrics.pValue]); // => [0.4,0.08]
```

There were 79 qualifying shuffles. Adding the observed assignment gives 80 / 1,000. Enumerating all 24 possible assignments gives 2 / 24, or about 0.0833. See the [independent checks](IMPLEMENTATION-REVIEW.md#permutation-tests-for-global-moran) and the [Manhattan taxi study](../../../gallery/src/autk-compute/moran.html).

## Scaling, density and prediction

### 97. Scale a column to the unit interval

Fit the range once. Values in a future batch can fall outside [0, 1].

```ts
const result = await engine.run({ algorithm: 'min-max', collection: sites, attributes: ['height'] });
console.log(column(result.collection, 'height_scaled')); // => [0,0.2,0.8,1]
```

### 98. Read the correlation matrix

The matrix uses attribute order on both axes. In this toy data, cost is exactly three times height plus one.

```ts
const result = await engine.run({
  algorithm: 'correlation-matrix', collection: sites, attributes: ['height', 'cost'],
});
console.log([...result.matrices!.correlation.data]); // => [1,1,1,1]
```

### 99. Estimate density at new locations

Fit one standard Gaussian centered at height 2. Evaluate it at heights 2 and 4. In two spatial dimensions use projected X and Y and select a bandwidth in the same units.

```ts
const model = await engine.fit({
  algorithm: 'kde', attributes: ['height'], parameters: { bandwidth: 1 },
  collection: { ...sites, features: sites.features.slice(0, 1) },
});
const query = { ...sites, features: sites.features.slice(0, 2) };
console.log(column(await model.predict(query), 'kde')); // => [0.39894228,0.05399097]
```

### 100. Shrink a regression slope

The original slope is 3. The penalty below equals the centered sum of squares of height. This halves the slope while keeping the fitted line through the means.

```ts
const model = await engine.fit({
  algorithm: 'ridge-regression', collection: sites, attributes: ['height'],
  target: 'cost', parameters: { alpha: 68 },
});
console.log(model.data.coefficients[0]); // => 1.5
```

### 101. Predict a binary class

For a probability of class 1, set `parameters: { output: 'probability' }`. The example checks training predictions. The [long trip study](../../../gallery/src/autk-compute/long-trips.ts) evaluates held-out predictions with a custom scoring algorithm.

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

## Shortest paths

Each vertex has a binary source flag. Links are directed and use the original `autkId`. Graph entries specify travel costs. Vertex 14 has no outgoing links.

```ts
const neighbors = new Map([
  [11, [{ id: 12, weight: 2 }, { id: 13, weight: 9 }]],
  [12, [{ id: 13, weight: 1 }]],
  [13, [{ id: 14, weight: 3 }]],
  [14, []],
]);
function mark(ids: number[]) {
  return { ...sites, features: sites.features.map(f => ({
    ...f, properties: { source: Number(ids.includes(f.autkId)) },
  })) };
}
```

### 102. Find the cheapest route from one source

The route from 11 to 13 costs 3 via 12. Going directly costs 9. The predecessor array uses zero-based row indices, so the predecessor of the third row is row 1.

```ts
const result = await engine.run({
  algorithm: 'shortest-path', collection: mark([11]), attributes: ['source'], weights: { neighbors },
});
console.log([column(result.collection, 'distance'), [...result.matrices!.predecessor.data]]); // => [[0,2,3,6],[0,0,1,2]]
```

### 103. Find the closest of two sources

Making 13 a second source cuts the travel cost to 14 from 6 to 3. See the [clinic access study](../../../gallery/src/autk-compute/access.ts) for a complete route reconstruction.

```ts
const result = await engine.run({
  algorithm: 'multi-source-shortest-path', collection: mark([11, 13]),
  attributes: ['source'], weights: { neighbors },
});
console.log(column(result.collection, 'distance')); // => [0,2,0,3]
```

## Matrix memory

### 104. Track live and peak matrix storage

An uploaded four-element f32 matrix takes 16 bytes. Releasing it lowers live storage and leaves the peak intact.

```ts
await engine.workspace(async gpu => {
  const m = await gpu.upload([1, 2, 3, 4]);
  gpu.release(m);
  console.log([gpu.memory.liveBytes, gpu.memory.peakBytes]); // => [0,16]
});
```
