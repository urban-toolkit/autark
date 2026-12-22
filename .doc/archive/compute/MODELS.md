# How do I train once and predict later?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [API reference](REFERENCE.md)

Run `node autk-compute/test/run-examples.mjs --source 68` from the repository root for a complete example. Replace `68` with any number below.

Use `engine.fit` to train one algorithm. Use `engine.pipeline(steps).fit` when preprocessing and prediction must be saved together. Both return portable models. The examples use a synthetic relationship where cost = 3 × height + 1.

| I want to… | Call |
| --- | --- |
| Inspect learned values | `model.data` on an individual model |
| Annotate a new collection | `model.predict(collection)` or `model.transform(collection)` |
| Also retrieve named outputs or independent matrices | `model.predictResult(collection)` |
| Keep predictions on the device | `model.predictGpu(gpu, input)` |
| Save the model, its bindings and version | `JSON.stringify(model)` |
| Restore it | `ComputeModel.fromJSON` for one algorithm or `ComputePipelineModel.fromJSON` for a pipeline |

## When should I call fit instead of run?

`run` gives the answers for this dataset. `fit` skips downloading training predictions. Use the fitted model for another dataset so its measurements stay comparable to the training rows.

### 05. Reuse a fitted transformation

The training mean stays fixed even when transforming a single row. Default standardized column names end in `_z`.

```ts
const scaler = await engine.fit({
  algorithm: 'standardize', collection: sites, attributes: ['height'],
});
const first = await scaler.transform({ ...sites, features: sites.features.slice(0, 1) });
console.log(column(first, 'height_z')); // => [-1.212678]
```

### 06. Save a model and predict a new value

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

## Training and saving pipelines

The first step receives the training attributes. Subsequent steps receive the previous GPU matrix or matching named fields. Each step must learn a reusable model. Only the last step can require a target. Intermediate features stay on the GPU during execution. The portable snapshot stores the stages in order. When loading a pipeline with custom steps, first register their definitions with the same versions.

**Why save the scaler?** If you standardize a single new row by fitting it again, its standardized value is always zero. A fitted scaler locates that row relative to the original population.

### 67. Train a scaler and a clustering model together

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

### 68. Restore a supervised pipeline and predict on a new site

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

## What is the difference between parameters and a model?

You choose `parameters` before training. The algorithm learns `model` from observations. For K-means you choose `k` and a seed. Training finds the centroids. Read them through `result.model!.data.centroids`. You only need `toJSON()` for the full snapshot.

Custom definitions can declare `validateParameters` and `validateModel`. Configuration values must survive a JSON round trip. The default learned format is a set of numeric arrays. Choose `modelFormat: 'structured'` to store labels, trees, matrices or [shaped tensors](REFERENCE.md#model-parameters-and-learned-state).

### 69. Give a custom algorithm structured options

The algorithm accepts a string, a flag and a list of weights. Narrow the values before using them. The shader receives the selected weights through a buffer.

```ts
C.registerAlgorithm({
  name: 'weighted-sum',
  async execute({ gpu, input, parameters }) {
    const { mode, normalize, weights } = parameters;
    if (mode !== 'sum' || typeof normalize !== 'boolean' || !Array.isArray(weights) ||
        weights.length !== 2 || !weights.every(Number.isFinite)) throw new Error('Invalid options');
    const w = await gpu.upload(Float32Array.from(weights));
    const body = 'let s = x0[row*2u]*x1[0] + x0[row*2u+1u]*x1[1];';
    const output = await gpu.map({ inputs: [input, w], rows: input.rows, cols: 1,
      body: body + (normalize ? 'return s / (x1[0]+x1[1]);' : 'return s;') });
    return { output };
  },
});
try {
  const result = await engine.run({ algorithm: 'weighted-sum', collection: sites,
    attributes: ['height', 'cost'], parameters: { mode: 'sum', normalize: true, weights: [1, 1] } });
  console.log(column(result.collection, 'weighted-sum')); // => [4.5,8.5,20.5,24.5]
} finally { C.unregisterAlgorithm('weighted-sum'); }
```

### 70. Save a learned matrix alongside category names

Learn the average height and label sites above that threshold. The reduction returns a GPU matrix. Its dimensions and values survive JSON export. After restoration the engine supplies the matrix in `gpuFitted`.

```ts
C.registerAlgorithm({
  name: 'height-band', modelFormat: 'structured',
  async execute({ gpu, input, gpuFitted, requested }) {
    const threshold = gpuFitted?.threshold ?? await gpu.reduce(input, 'mean');
    const model = { threshold, labels: ['short', 'tall'] };
    if (requested?.output === false) return { model };
    const output = await gpu.map({ inputs: [input, threshold], rows: input.rows, cols: 1,
      body: 'return select(0.0, 1.0, x0[i] > x1[0]);' });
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

## Can I keep using the GPU after loading a model?

Portable prediction uploads the required weights. When all training and prediction happen within one callback, [`gpu.fit`](WORKSPACE.md#54-fit-once-and-predict-on-a-new-matrix) keeps a workspace-local model alive until the callback ends.

### 71. Feed predictions from a restored pipeline into a GPU reduction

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
