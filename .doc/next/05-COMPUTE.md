# 5. From individual GPU calls to reusable analyses

The [earlier Compute API](10-PUBLIC-API.md#compute) gave applications two main ways to work on the GPU. They could evaluate a formula over features with `gpgpuPipeline()` or measure a scene from a set of viewpoints with `renderPipeline()`. Both worked well when one call answered the question.

[Shadows](../../usecases/src/shadows/src/compute-temporal.ts) shows why that was only a starting point. To measure continuous shade, the application needs observations for many sun directions, their order in time and a way to count consecutive shaded intervals. To identify the building responsible, it also needs [ray intersections](../../usecases/src/shadows/src/compute-attribution.ts). Returning a JavaScript collection after each step would force the application to move intermediate results back and forth.

The same problem comes up in machine learning. Principal component analysis (PCA) needs centering, a covariance matrix, an eigensolver and a projection. An author implementing another method should be able to reuse those operations without writing WebGPU setup code or borrowing private helpers from PCA.

## What changed in the engine

The engine now supports two levels of use. You can ask for a complete analysis by name, or compose the operations that implement it. **Built-in and external algorithms use the same public workspace methods.** A single algorithm definition can serve applications that need ordinary JavaScript results and applications that want to continue computing on the GPU.

| What you want to do | Where to start |
| --- | --- |
| Discover the 16 built-ins and any extensions, then analyze a collection | `listAlgorithms()` and `run()` |
| Learn a model once and apply it to new observations | `fit()` and `model.predict()` |
| Learn scaling on training data and reuse it for new predictions | `pipeline()` combines scaling and prediction in one fitted model |
| Evaluate a custom formula, measure image coverage or find a ray hit | `gpgpuPipeline()`, `renderPipeline()` or `raycastPipeline()` |
| Query the same geometry from many viewpoints or directions | `prepareRender()` or `prepareRaycast()` |
| Feed one operation into the next or count uninterrupted intervals | `workspace()` or `reduceRuns()` |

Existing calls such as `new ComputeGpgpu().run()` still use the same implementation as their engine counterparts. You can adopt the new operations as you need them.

## A complete algorithm in one call

Suppose a planning study starts with four building heights. The analyst wants the mean. In a WebGPU browser, the only inputs are the collection and the property to summarize.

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
```

Compute packs the heights into a four-row column. The registered algorithm receives all four observations together. That distinction matters for clustering, regression and neighborhood analysis, where an individual feature's result depends on other rows. The engine also accepts [structured fields](../archive/compute/FIELDS.md) such as geometry, time series and images.

A million buildings can make even a simple calculation expensive. You can add `batchSize: 65536` to the same call to limit how many rows travel together. Compute combines the partial statistics on the GPU, including the differences between batch means. The answer still describes the entire city. [Measurements and examples](../archive/compute/SCALING.md) show the trade-off between memory and execution time.

## A question that takes two passes

The planner now wants to know how many meters of building height would need to be removed to meet an 8 m limit. Averaging first would hide both violations because the mean is only 7 m. Instead, compute the excess for each building and then sum the results.

```ts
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

The one line of WGSL produces `[0, 0, 2, 4]`. The workspace passes that column directly into a reduction. Only the total, 6 m, reaches JavaScript in this example. The workspace releases its matrices when the callback ends. Some iterative algorithms also read small values to check convergence.

For a one-off study, the formula can stay in the application. When other analyses need the same operation, [register an algorithm](../archive/compute/ML-AND-EXTENSIBILITY.md#48-check-register-inspect-and-remove-an-algorithm) to give it a name, parameters and an execution function. The [taxi trip example](../../gallery/src/autk-compute/long-trips.ts) does this for the Brier score, which measures the error in predicted probabilities.

## How the code fits together

```text
autk-compute/src/
├── engine.ts             Public entry point for an analysis
├── algorithms/           Registration, training, prediction and saved models
│   └── builtin/          Algorithm definitions grouped by family
├── pipelines/            gpgpu/ for formulas, render/ for pixels, raycast/ for hits
└── workspace/
    ├── workspace.ts      Compose operations and control which results to read
    ├── stdlib/           Reusable math, geometry, spatial indexes and graph operations
    └── runtime/          WebGPU devices, buffers and shader execution
```

Follow [PCA](../../autk-compute/src/algorithms/builtin/dimensionality/pca.ts) to see the division of work. The algorithm chooses how many components to keep. It calls `gpu.moments()`, `gpu.covariance()`, `gpu.symmetricEigen()` and `gpu.multiply()` for the mathematics. The [workspace](../../autk-compute/src/workspace/workspace.ts) manages the intermediate matrices, and the runtime submits the GPU work.

In Shadows, the application chooses the solar model, observation times and rules for crediting buildings. Compute provides the reusable scene, ray queries and numerical operations.

## How the results were checked

The [validation suite](../archive/compute/ALGORITHM-VALIDATION.md) compares all 16 built-ins with independent NumPy, SciPy, scikit-learn and PySAL results. It measures execution time, matrix storage and transfers separately. The timings describe one device and specific datasets. The accuracy checks measure agreement with the reference implementations.

[104 runnable examples](../archive/compute/EXAMPLES.md) · [API reference](../archive/compute/REFERENCE.md) · [Source guide](../archive/compute/ARCHITECTURE.md) · [Next — Workspace UI](06-WORKSPACE-UI.md)
