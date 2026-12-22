# Can a feature contain a geometry, series or image?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [API reference](REFERENCE.md)

Run `node autk-compute/test/run-examples.mjs --source 59` from the repository root for a complete example. Replace `59` with any number below.

Yes. There are two common ways to use a site's measurements.

| Goal | Input | Output |
| --- | --- | --- |
| Extract a few numbers in a shader | `variableMapping` with geometry, arrays and matrices | `resultField` or `outputColumns` |
| Preserve an entire image, series or geometry | An `inputs` schema and an `execute` callback | Named `outputs` with shapes and GPU buffers |

A registered algorithm can use the same schema as a one-off `gpgpuPipeline`. The built-in algorithms expect numeric columns. To cluster images, for example, first decide which pixel values or descriptors should be comparable across sites, then pass a dense numeric matrix to K-means.

## How do I extract numbers for another algorithm?

Bind `'geometry'` for the actual feature geometry and `'properties.geometry'` for an ordinary property named geometry. This shortcut preserves the feature order. It lets us choose exactly three values to summarize.

### 59. Analyze a point, a time series and an image patch per feature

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

## Structured inputs and outputs

Declare the field shape once. `rows` counts features. A dense field has one flattened row per feature. A variable-length field has a row per item and a separate offsets array. For series lengths 2, 0, 1 and 1, the offsets are `[0, 2, 2, 3, 4]`. Equal consecutive offsets mean an empty series.

A property binds by name unless remapped with `attributes`. Geometry defaults to the feature's top-level geometry. Returning a new geometry writes it under `properties.compute`. The original remains available.

### 60. Transform a color image per site

The three channels of each pixel are adjacent in memory. Keep the image dimensions and replace the pixel buffer in one operation.

```ts
const photos = { ...sites, features: sites.features.map(site => ({
  ...site, properties: { photo: [[[10, 20, 30], [40, 50, 60]]] },
})) };
const result = await engine.gpgpuPipeline({
  collection: photos, inputs: { photo: { type: 'image', height: 1, width: 2, channels: 3 } },
  async execute({ gpu, inputs, rows }) {
    const data = await gpu.map({ inputs: [inputs.photo.data], rows, cols: 6, body: 'return 255.0 - x0[i];' });
    return { outputs: { negative: { ...inputs.photo, data } } };
  },
});
console.log(column(result, 'negative')[0]); // => [[[245,235,225],[215,205,195]]]
```

### 61. Scale irregular time series without changing the timestamps

Each sample is a pair of elapsed minutes and a reading. The second site has no samples. Reuse the offsets to preserve every series length.

```ts
const samples = [[[0, 1], [7, 2]], [], [[3, 4]], [[1, 5]]];
const sensors = { ...sites, features: sites.features.map((site, i) => ({
  ...site, properties: { history: samples[i] },
})) };
C.registerAlgorithm({
  name: 'double-readings', inputs: { history: { type: 'timeseries', irregular: true } },
  async execute({ gpu, inputs }) {
    const series = inputs.history;
    const data = await gpu.map({ inputs: [series.data], rows: series.data.rows, cols: 2,
      body: 'return select(x0[i], x0[i] * 2.0, col == 1u);' });
    return { outputs: { scaled: { ...series, data } } };
  },
});
try {
  const result = await engine.run({ algorithm: 'double-readings', collection: sensors });
  console.log(result.outputs!.scaled); // => [[[0,2],[7,4]],[],[[3,8]],[[1,10]]]
} finally { C.unregisterAlgorithm('double-readings'); }
```

### 62. Return a translated geometry

Add five units to X for every point. The topology stays the same. Compare the original point with the derived point under `properties.compute`.

```ts
const result = await engine.gpgpuPipeline({
  collection: sites, inputs: { location: { type: 'geometry' } },
  async execute({ gpu, inputs }) {
    const g = inputs.location;
    const points = await gpu.map({ inputs: [g.points], rows: g.points.rows, cols: 4,
      body: 'return x0[i] + select(0.0, 5.0, col == 0u);' });
    return { outputs: { moved: { ...g, points } } };
  },
});
const first = result.features[0];
console.log([first.geometry.coordinates, first.properties!.compute.moved.coordinates]); // => [[0,0,2],[5,0,2]]
```

## What if the result has a different shape?

A named field in `outputs` still has one value per feature. A matrix in `matrices` belongs to the whole analysis. Declare `targetWidth` when a supervised algorithm expects several numeric target columns. The built-in regression expects one target.

### 63. Return a matrix with a different row count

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

### 64. Bind two target columns in order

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

## How do I avoid downloading a large result?

Use `gpu.uploadFields` for a collection. A registered algorithm accepts resident handles as `inputs`. A structured GPGPU call takes its schema as `inputs` and existing buffers as `fields`. Select the final subset with `gpu.readFields`.

### 65. Keep tensors on the GPU and download just one field

A tensor has one flattened row per site. This algorithm returns the tensor and its first value. Only the four scalar values cross back to the CPU.

```ts
const observations = { ...sites, features: sites.features.map((site, i) => ({
  ...site, properties: { cube: [[[i, 1]], [[2, 3]]] },
})) };
const schema = { cube: { type: 'tensor', shape: [2, 1, 2] } } as const;
C.registerAlgorithm({
  name: 'first-cell', inputs: schema,
  async execute({ gpu, rows, inputs }) {
    const data = await gpu.map({ inputs: [inputs.cube.data], rows, cols: 1, body: 'return x0[row * 4u];' });
    return { outputs: { cube: inputs.cube, first: { type: 'scalar', data } } };
  },
});
try {
  await engine.workspace(async gpu => {
    const inputs = await gpu.uploadFields(observations, schema);
    const result = await gpu.run({ algorithm: 'first-cell', inputs });
    const { first } = await gpu.readFields({ first: result.outputs!.first });
    console.log([first, gpu.readbacks.bytesRead]); // => [[0,1,2,3],16]
  });
} finally { C.unregisterAlgorithm('first-cell'); }
```

### 66. Pass an algorithm result to a GPGPU program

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
    const input = await gpu.upload(new Float32Array([2, 7, 4, 13, 10, 31, 12, 37]), 2);
    const pairs = await gpu.run({ algorithm: 'site-pair', input });
    const result = await gpu.gpgpuPipeline({
      inputs: { pair: { type: 'vector', length: 2 } }, fields: pairs.outputs!,
      async execute({ gpu, inputs, rows }) {
        const data = await gpu.map({ inputs: [inputs.pair.data], rows, cols: 1, body: 'return x0[row * 2u + 1u];' });
        return { outputs: { cost: { type: 'scalar', data } } };
      },
    });
    const before = gpu.readbacks.reads;
    const { cost } = await gpu.readFields(result.outputs);
    console.log([before, cost]); // => [0,[7,13,31,37]]
  });
} finally { C.unregisterAlgorithm('site-pair'); }
```

See the [shape table and memory layout](REFERENCE.md#geometry-time-series-and-images) for all field types, including variable sequences and multichannel series.
