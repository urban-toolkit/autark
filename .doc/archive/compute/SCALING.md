# Preserving small differences and scaling GPU analyses

[Compute overview](../../next/05-COMPUTE.md) · [API reference](REFERENCE.md) · [Raw measurements](scale-observations.json)

## When a distance disappears

Two surveyed points have northings of 4,500,000.0 m and 4,500,000.2 m. At that magnitude the nearest representable f32 values are half a meter apart. Converting both northings directly to f32 makes their separation zero. DBSCAN with a 0.1 m radius and two required samples would group the points together.

```ts
import { AutkComputeEngine } from '@urban-toolkit/autk-compute'

const engine = new AutkComputeEngine()
const collection = {
  type: 'FeatureCollection' as const,
  features: [4500000, 4500000.2].map(y => ({
    type: 'Feature' as const, geometry: null, properties: { x: 583000, y },
  })),
}
const result = await engine.run({
  algorithm: 'dbscan', collection, attributes: ['x', 'y'],
  parameters: { eps: 0.1, minSamples: 2 }, resultField: 'cluster',
})
console.log(result.collection.features.map(f => f.properties!.compute.cluster)) // [-1, -1]
```

The two points are correctly classified as noise. When a dense column's range is less than half its smallest absolute endpoint, eligible collection algorithms subtract its minimum in JavaScript before conversion. The GPU receives northings of 0 and approximately 0.2. The same approach keeps millisecond differences in numeric timestamps.

Portable models store learned values in original units. Prediction derives a common origin from the fitted model so changing the query batch cannot change the frame. The [browser tests](../../../autk-compute/test/algorithms/scale.webgpu.ts) exercise JSON replay, regression targets and multi-stage prediction.

This works for algorithms declaring `translation`. Raw workspace matrices, structured fields, arbitrary WGSL, class labels and graph flags retain their existing conventions. Choose a common origin before packing raw coordinates. Detail lost in an earlier f32 conversion cannot be recovered. Wide ranges can still cause rounding.

## Choosing a batch size

Calling `standardize` separately on two neighborhoods gives each neighborhood its own mean. To compare them with a single citywide baseline, make one call and let Compute partition the rows internally.

```ts
const model = await engine.fit({
  algorithm: 'standardize', collection, attributes: ['y'], batchSize: 1,
})
console.log(model.data.mean[0]) // approximately 4500000.1
const scaled = await model.transform(collection, { batchSize: 1 })
```

A batch size of one makes the distinction easy to see. In production start with the automatic size. It targets 16 MiB per dense matrix and respects device binding limits. Use a smaller `batchSize` to trade time for memory. Keep input values stable until the operation completes.

- Descriptive statistics, standardization and min-max scaling merge partial summaries on the GPU. Variance accounts for the separation between the batch means. The scalers reuse one global model for each output chunk.
- A fitted model or sequential pipeline can predict in chunks when all stages declare independent dense predictions. The learned state and each working matrix must fit the device. Host collections and final outputs still occupy host memory.
- Other training operations keep their full input. Requesting a split on an unsupported operation raises an error. Splitting DBSCAN at an arbitrary row boundary could disconnect a cluster.

Already receiving data in chunks? Supply a synchronous or asynchronous iterable of complete rows. Only the requested result needs to leave the GPU.

```ts
const mean = await engine.workspace(async gpu => {
  const chunks = [new Float32Array([1, 2]), new Float32Array([6])]
  const summary = await gpu.summarizeBatches(chunks, 1)
  return (await gpu.read(summary.mean))[0]
})
console.log(mean) // approximately 3
```

The benchmark summarizes 1,048,576 rows with six columns, including input generation, upload and final mean and variance reads. All three cases returned the expected values, transferred 72 bytes and performed zero intermediate reads.

| Rows per chunk | Peak live matrix storage | Median time |
| ---: | ---: | ---: |
| 1,048,576 | 72.0 MiB | 16.4 ms |
| 699,050 (automatic) | 48.0 MiB | 18.5 ms |
| 65,536 | 4.5 MiB | 65.1 ms |

`gpu.memory` measures live matrices. Reusable spare buffers, staging, textures, host arrays and driver allocations are outside this counter.

## Grouping iterations

K-means used to wait for the CPU to inspect a displacement after every update. `gpu.iterate` keeps the first converged state on the GPU, then reads one flag after up to four steps. The returned count identifies the first step that met the tolerance. Use a pure update because the callback can run extra times before the check.

```ts
const steps = await engine.workspace(async gpu => {
  const start = await gpu.upload([8])
  const fit = await gpu.iterate(start, {
    maxIterations: 20, tolerance: 1,
    step: (g, x) => g.map({ inputs: [x], rows: 1, cols: 1, body: 'return x0[i] / 2.0;' }),
  })
  return fit.iterations
})
console.log(steps) // 3, with successive values 4, 2 and 1
```

For a different stopping rule, `gpu.sequence(inputs, async child => …)` groups numerical passes and reuses released scratch space. Return the matrix you want to retain. Reads, internal capacity limits and the end of the sequence trigger submission. Logistic regression uses this method and keeps its existing gradient check every ten iterations and at the final step.

| Resident workload, 8,192 rows | Before | Grouped | Control bytes before → after |
| --- | ---: | ---: | ---: |
| K-means, three clusters | 47.3 ms | 12.8 ms | 152 → 40 |
| Binary logistic regression | 124.9 ms | 29.8 ms | 60 → 60 |

These are medians of five timed runs after warm-up, including final output reads. The [analytics benchmark](../../../autk-compute/test/algorithms/analytics-benchmark.webgpu.ts) checks K-means labels and stopping iterations against an independent CPU loop.

## Choosing a neighbor search

Use `gpu.nearestNeighbors(points, { k: 5 })` for automatic selection. When several queries use the same reference set, `await gpu.spatialIndex(points)` builds a reusable index. Both nearest-neighbor and radius queries score candidates in every dimension. For vectors wider than 16 columns, boxes on the first 16 supply a conservative lower bound. Extra dimensions can reduce pruning efficiency. The search remains exact relative to the same f32 distance calculation.

The benchmark queries each row against the other rows for five neighbors. Every index matched the direct scan, including tie order. Times include output reads. The middle timing includes building the index.

| Rows | Dimensions | Direct ms | Build and search ms | Reused index ms |
| ---: | ---: | ---: | ---: | ---: |
| 16,384 | 4 | 11.4 | 6.4 | 3.0 |
| 16,384 | 8 | 14.5 | 19.0 | 15.1 |
| 16,384 | 24 | 57.4 | 113.3 | 108.6 |
| 32,768 | 8 | 49.7 | 36.3 | 32.7 |
| 65,536 | 6 | 135.1 | 31.1 | 25.5 |

For at least 1,024 reference points and a tree that fits, automatic selection uses a BVH starting at 2²⁷ query-reference pairs for 1–4 dimensions and 2³⁰ for 5–8 dimensions. It scans directly above eight dimensions. These thresholds are heuristics. Try explicit `'bvh'`, `'grid'` or `'brute-force'` on your data, especially for repeated searches or uneven distributions.

## Reproduction

Measurements used Chrome 159.0.8154.110 on Apple Metal 3. The scale cases report the median of three runs after warm-up. The neighbor fixture uses seeded, uniformly distributed coordinates on a 1/1024 grid. Results depend on hardware, browser and data distribution. The baseline for the grouped iteration comparison was commit `a670564e`.

```sh
node autk-compute/test/run-webgpu.mjs
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/scale-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/release-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/analytics-benchmark.webgpu.ts
```
