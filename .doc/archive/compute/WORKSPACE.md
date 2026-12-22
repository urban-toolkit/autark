# What stays on the GPU?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [API reference](REFERENCE.md)

Run `node autk-compute/test/run-examples.mjs --source 53` from the repository root for a complete example. Replace `53` with any number below.

Use `engine.workspace(async gpu => …)` to pass results between operations. `GpuWorkspace.run` is the standalone entry point. The callback owns the buffers.

```text
FeatureCollection → gpu.gpgpuPipeline → gpu.run → gpu.reduce → gpu.read → JavaScript
                   └────────────── GPU matrices ─────────────┘
```

A `GpuMatrix` is a handle with `rows`, `cols` and `kind`. The numbers stay on the device until you read them. Return ordinary values from the callback. A prepared scene can outlive a workspace, while a workspace matrix or local model expires when its callback finishes.

## Keeping results on the GPU

**Is the transfer count always zero?** A standardization followed by a reduction can finish without intermediate reads. During training, K-means reads four bytes after each group of up to four iterations to check convergence. Regression reads four bytes to check rank. Global Moran’s I reads four bytes to reject constant attributes. PCA can fit and project without a readback. Your own callback may read additional data. Inspect `gpu.readbacks` before and after reading a result.

`gpu.run` requests row output by default. Ask for learned buffers with `model: true` or diagnostics with `metrics: true`. With `engine.run` the library builds JavaScript results for you. Both paths call the same registered `execute` function.

### 53. Pass a feature calculation to an algorithm

The workspace owns the intermediate matrix. Only the final z-scores cross back to JavaScript. A single output column defaults to `value` inside the workspace.

```ts
await engine.workspace(async gpu => {
  const heights = await gpu.gpgpuPipeline({
    collection: sites, variableMapping: { h: 'height' }, wgslBody: 'return 2.0 * h;',
  });
  const scaled = await gpu.run({ algorithm: 'standardize', input: heights.output });
  const before = gpu.readbacks.reads;
  const values = await gpu.read(scaled.output!);
  console.log([before, gpu.readbacks.bytesRead, ...values]); // => [0,16,-1.212678,-0.727607,0.727607,1.212678]
});
```

### 54. Fit once and predict on a new matrix

The model and its matrices belong to the workspace. Regression reads one status word during training to reject dependent predictors. The prediction stays on the GPU until the final read.

```ts
await engine.workspace(async gpu => {
  const input = await gpu.upload(new Float32Array([2, 4, 10, 12]));
  const target = await gpu.upload(new Float32Array([7, 13, 31, 37]));
  const line = await gpu.fit({ algorithm: 'linear-regression', input, target });
  const next = await line.predict(await gpu.upload(new Float32Array([6])));
  console.log([...await gpu.read(next)]); // => [19]
});
```

### 55. Read just the cluster centers

K-means keeps the first converged centers while finishing a [group of updates](SCALING.md#grouping-iterations). Its centroids stay on the GPU until requested. Sorting the two centers makes the example independent of label order.

```ts
await engine.workspace(async gpu => {
  const input = await gpu.upload(new Float32Array([2, 4, 10, 12]));
  const model = await gpu.fit({ algorithm: 'kmeans', input, parameters: { k: 2 } });
  const centers = await gpu.read(model.data.centroids);
  console.log([...centers].sort((a,b) => a-b)); // => [3,11]
});
```

### 56. Use a summary as a kernel input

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

### 57. Compose class visibility with a numerical reduction

A camera at 20 m above a 10 m square sees a ground fraction of 1/16. The two columns include the background. The row sum should be one.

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
  const total = await gpu.reduce(await gpu.transpose(view.output), 'sum');
  console.log([view.columns, ...await gpu.read(total)]); // => [["polygons","background"],1]
});
```

## How do I reuse the building blocks of native algorithms?

The built-ins use the same public `GpuWorkspace` you receive in `execute`. You can combine those operations directly or register the combination under a name. [Here are the shape and transfer rules](REFERENCE.md#numerical-primitives).

### 73. Center new observations with training means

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

### 74. Find the two nearest sites

Each row is a point on a line. With no reference matrix, each point excludes its own row. The first point at 0 has neighbors at 2 and 5. Their squared distances are 4 and 25.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([0, 2, 5]));
  const ids = await gpu.nearestNeighbors(x, { k: 2 });
  const d2 = await gpu.squaredDistances(x, x, ids);
  console.log([[...await gpu.read(ids)], [...await gpu.read(d2)]]); // => [[1,2,0,2,1,0],[4,25,4,9,9,25]]
});
```

### 75. Select the two highest scores per row

`topK` returns column indices. Feed them to `gather` to retrieve values. Tied scores keep column order.

```ts
await engine.workspace(async gpu => {
  const scores = await gpu.upload(new Float32Array([2, 9, 4, 8, 8, 1]), 3);
  const ids = await gpu.topK(scores, { k: 2 });
  const best = await gpu.gather(scores, ids, 'columns');
  console.log([[...await gpu.read(ids)], [...await gpu.read(best)]]); // => [[1,2,0,1],[9,4,8,8]]
});
```

### 76. Solve two least squares problems together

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

### 77. Register a nearest neighbor distance algorithm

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

## Ordering and spatial search

### 83. Count categories and find their starting positions

Three sites belong to category 0, one to category 1 and two to category 2. If you grouped them, the first site in category 2 would start at position 4.

```ts
await engine.workspace(async gpu => {
  const categories = await gpu.upload(new Uint32Array([2, 0, 1, 0, 2, 0]));
  const counts = await gpu.histogram(categories, 3);
  const starts = await gpu.scan(counts, { exclusive: true });
  console.log([[...await gpu.read(counts)], [...await gpu.read(starts)]]); // => [[3,1,2],[0,3,4]]
});
```

### 84. Sort rows or keep the permutation

Each row contains a site ID and a height. Sort by height or ask for the original row positions to reorder another matrix with `gpu.gather`. Equal heights keep their original order.

```ts
await engine.workspace(async gpu => {
  const sites = await gpu.upload([11, 6, 12, 2, 13, 6], 2);
  const sorted = await gpu.sort(sites, { column: 1 });
  const ids = await gpu.argsort(sites, { column: 1 });
  console.log([[...await gpu.read(sorted)], [...await gpu.read(ids)]]); // => [[12,2,11,6,13,6],[1,0,2]]
});
```

### 85. Keep selected rows

A nonzero flag keeps the corresponding row. An empty selection returns `null`.

```ts
await engine.workspace(async gpu => {
  const values = await gpu.upload([2, 4, 10, 12]);
  const mask = await gpu.upload(new Uint32Array([1, 0, 0, 1]));
  const selected = await gpu.compact(values, mask);
  console.log(selected ? [...await gpu.read(selected)] : []); // => [2,12]
});
```

### 86. Find every site within a radius

The first two sites are exactly five meters apart. The last site has no neighbors. Row `i` occupies positions from `offsets[i]` up to but excluding `offsets[i+1]`. Equal offsets mean an empty row.

```ts
await engine.workspace(async gpu => {
  const points = await gpu.upload([0, 0, 3, 4, 12, 0], 2);
  const { offsets, indices } = await gpu.radiusNeighbors(points, { radius: 5 });
  const ids = indices ? [...await gpu.read(indices)] : [];
  console.log([[...await gpu.read(offsets)], ids]); // => [[0,1,2,2],[1,0]]
});
```

### 87. Reuse a point index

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

## GPU workspaces

Use `gpu.map` for one returned value per output cell. Use `gpu.reduce` to combine rows, or `gpu.scatter` when many rows update the same destination. A group can be a fixed list of rows or a label computed by a prior GPU operation.

### 36. Upload, map, release and read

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

### 37. Transpose and multiply matrices

The second argument to `upload` sets the column count. The first row of A is [1, 2] and the second is [3, 4]. The diagonal of A × Aᵀ contains the squared row lengths.

```ts
await engine.workspace(async gpu => {
  const a = await gpu.upload(new Float32Array([1,2,3,4]), 2);
  const product = await gpu.multiply(a, await gpu.transpose(a));
  console.log([...await gpu.read(product)]); // => [5,11,11,25]
});
```

### 38. Reduce columns independently

The seven operations in example 13 also work on matrices. These columns have means 3 and 15.

```ts
await engine.workspace(async gpu => {
  const x = await gpu.upload(new Float32Array([2,10,4,20]), 2);
  const means = await gpu.reduce(x, 'mean');
  console.log([...await gpu.read(means)]); // => [3,15]
});
```

### 39. Reduce fixed groups of row indices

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

### 40. Compute group labels on the GPU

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

### 41. Scatter votes into a histogram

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

### 42. Count runs from ordinary or packed masks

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

## When do I need a complete shader?

Start with `map`. Use `dispatch` when the shader needs its own workgroup layout, or `pass` for existing bindings. Example 52 shows the lower-level `GpuPipeline` base class used by the standalone engines.

### 43. Dispatch a complete shader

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

### 44. Run a named pass on an existing buffer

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

### 52. Extend the low-level pipeline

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

## How do I cancel work?

### 51. Cancel work and recognize the error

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

**Next** · [GPU predictions from a saved pipeline](MODELS.md#71-feed-predictions-from-a-restored-pipeline-into-a-gpu-reduction) · [Camera pixels as ray origins](COMPUTE-CAPABILITIES.md)
