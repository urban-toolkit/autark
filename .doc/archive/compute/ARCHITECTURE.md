# Finding your way around Compute

[Compute overview](../../next/05-COMPUTE.md) · [Runnable examples](EXAMPLES.md)

Start with [the public exports](../../../autk-compute/src/index.ts) to see what applications can import. Open [the engine](../../../autk-compute/src/engine.ts) to follow a call. Applications import from `@urban-toolkit/autk-compute`. The source paths below are for contributors.

```text
src/
├── index.ts
├── engine.ts
├── algorithms/
│   └── builtin/
│       ├── classification/
│       ├── clustering/
│       ├── graph/
│       ├── dimensionality-reduction/
│       ├── neighbors/
│       ├── regression/
│       ├── spatial/
│       └── statistics/
├── pipelines/
│   ├── triangle-scene.ts
│   ├── gpgpu/
│   ├── render/
│   └── raycast/
└── workspace/
    ├── workspace.ts
    ├── stdlib/
    │   ├── data/
    │   ├── geometry/
    │   ├── graph/
    │   ├── linear-algebra/
    │   ├── matrix/
    │   ├── ordering/
    │   ├── random/
    │   ├── spatial/
    │   │   └── indexing/
    │   │       └── bvh/
    │   └── statistics/
    └── runtime/
```

## What belongs where?

| Directory | Responsibility | Example |
| --- | --- | --- |
| `algorithms/` | Registered methods, training, prediction and model state | PCA chooses which components to retain. |
| `pipelines/` | Feature programs, camera and scene preparation, rasterization and ray queries | Render resolves viewpoints. Raycast interprets hits. |
| `workspace/` | GPU composition, resource lifetime and the flat `GpuWorkspace` API | `gpu.nearestNeighbors()` returns a matrix for the next operation. |
| `workspace/stdlib/` | Reusable operations on the CPU or GPU | Geometry packs triangles. Spatial indexing builds trees. |
| `workspace/runtime/` | Device acquisition, buffers, transfers and kernel execution | A dispatch binds buffers and submits commands. |

The standard library is an internal source layout. Applications and custom algorithms keep calling `gpu.moments()`, `gpu.nearestNeighbors()` and other methods directly. Moving a helper into `stdlib/` does not add a public method.

## Follow a call

| Start here | Follow it to |
| --- | --- |
| `engine.listAlgorithms()`, `registerAlgorithm()` | [Definitions, validation and registration](../../../autk-compute/src/algorithms/registry.ts) |
| `engine.run()`, `engine.fit()`, `gpu.run()`, `gpu.fit()` | [Stage execution](../../../autk-compute/src/algorithms/execution.ts) and [GPU results and model buffers](../../../autk-compute/src/algorithms/resident.ts) |
| `engine.pipeline()`, `model.predict()` | [Estimator chains](../../../autk-compute/src/algorithms/pipeline.ts), [model replay](../../../autk-compute/src/algorithms/model.ts) and [portable state](../../../autk-compute/src/algorithms/serialization.ts) |
| `engine.gpgpuPipeline()`, `engine.reduceRuns()` | [Feature calculations](../../../autk-compute/src/pipelines/gpgpu/gpgpu.ts) and [membership](../../../autk-compute/src/pipelines/gpgpu/feature-sets.ts) |
| `engine.renderPipeline()`, `engine.prepareRender()` | [Rendering](../../../autk-compute/src/pipelines/render/render.ts), [directional queries](../../../autk-compute/src/pipelines/render/directional.ts) and [pixel outputs](../../../autk-compute/src/pipelines/render/pixels.ts) |
| `engine.raycastPipeline()`, `engine.prepareRaycast()` | [Prepared ray queries](../../../autk-compute/src/pipelines/raycast/raycast.ts), [ray inputs and hits](../../../autk-compute/src/pipelines/raycast/scene.ts) and [shared scene inputs](../../../autk-compute/src/pipelines/triangle-scene.ts) |
| `engine.workspace()` | [Composition, ownership and operation dispatch](../../../autk-compute/src/workspace/workspace.ts) |
| `gpu.uploadFields()`, `gpu.readFields()` | [Field packing](../../../autk-compute/src/workspace/stdlib/data/feature-fields.ts), [field types](../../../autk-compute/src/workspace/stdlib/data/types.ts) and [geometry encoding](../../../autk-compute/src/workspace/stdlib/data/geometry-encoding.ts) |
| `gpu.upload()`, `gpu.read()`, `gpu.release()` | [Buffer ownership and transfers](../../../autk-compute/src/workspace/runtime/buffers.ts) |
| `gpu.map()`, `gpu.scatter()`, `gpu.dispatch()`, `gpu.pass()` | [Kernel execution](../../../autk-compute/src/workspace/runtime/execution.ts) and [WebGPU helpers](../../../autk-compute/src/workspace/runtime/gpu-pipeline.ts) |

## Example 1. Follow PCA

The [PCA definition](../../../autk-compute/src/algorithms/builtin/dimensionality-reduction/pca.ts) chooses the number of components, describes learned state and orchestrates these public workspace calls.

```text
gpu.moments()          → workspace/stdlib/statistics/moments.ts
gpu.covariance()       → workspace/stdlib/statistics/covariance.ts
gpu.symmetricEigen()   → workspace/stdlib/linear-algebra/eigen.ts
gpu.multiply()         → workspace/stdlib/linear-algebra/multiply.ts
```

Change the way PCA selects components in the definition. Change the symmetric eigensolver in [linear algebra](../../../autk-compute/src/workspace/stdlib/linear-algebra/eigen.ts) and its [shader](../../../autk-compute/src/workspace/stdlib/linear-algebra/shaders/symmetric-eigen.wgsl). An external algorithm can reuse the same solver.

## Example 2. Follow a neighborhood query

[Nearest and radius queries](../../../autk-compute/src/workspace/stdlib/spatial/neighbors.ts) share candidate traversal and [distance calculations](../../../autk-compute/src/workspace/stdlib/spatial/distances.ts). [Index selection](../../../autk-compute/src/workspace/stdlib/spatial/indexing/spatial-index.ts) decides when to use direct search. An explicit `gpu.spatialIndex(points)` reuses the same builder across calls.

- [Point ordering](../../../autk-compute/src/workspace/stdlib/spatial/indexing/grid.ts) assigns spatial keys. It uses either a [stable sort](../../../autk-compute/src/workspace/stdlib/ordering/sort.ts) or a [histogram](../../../autk-compute/src/workspace/stdlib/ordering/histogram.ts), [prefix sum](../../../autk-compute/src/workspace/stdlib/ordering/scan.ts) and scatter.
- [Point BVH construction](../../../autk-compute/src/workspace/stdlib/spatial/indexing/bvh/points.ts) runs on the GPU. Raycasting builds its triangle tree on the CPU. Both use the [shared node layout](../../../autk-compute/src/workspace/stdlib/spatial/indexing/bvh/shaders/bvh.wgsl).
- [Spatial weights](../../../autk-compute/src/workspace/stdlib/spatial/weights.ts) turn neighbor indices into a sparse graph. [Spatial lag](../../../autk-compute/src/workspace/stdlib/spatial/lag.ts) applies the graph to observations. [Moran's I](../../../autk-compute/src/algorithms/builtin/spatial/moran.ts) composes these operations.

## Example 3. Follow a graph algorithm

- [KNN regression and classification](../../../autk-compute/src/algorithms/builtin/neighbors/knn.ts) share one training and prediction path. Both call `gpu.nearestNeighbors` and [`gpu.neighborReduce`](../../../autk-compute/src/workspace/stdlib/graph/neighborhood.ts). The reducer chooses a mean or a vote.
- [DBSCAN](../../../autk-compute/src/algorithms/builtin/clustering/dbscan.ts) builds an inclusive radius graph, uses `gpu.degree` to identify core points, labels their [connected components](../../../autk-compute/src/workspace/stdlib/graph/connected-components.ts) and assigns border points with a masked minimum. The graph operations also accept dense KNN indices.
- [Model materialization](../../../autk-compute/src/algorithms/resident.ts) can reuse unchanged training inputs packed on the CPU. Binding a buffer for GPU work invalidates that shortcut. [Device-side fitting](../../../autk-compute/src/algorithms/execution.ts) copies borrowed model fields within the workspace so callers can release the originals.

## Example 4. Follow a triangle through two pipelines

The [shared scene adapter](../../../autk-compute/src/pipelines/triangle-scene.ts) turns layers or an explicit mesh into local coordinates and a feature lookup table. The [triangle packer](../../../autk-compute/src/workspace/stdlib/geometry/triangles.ts) accepts plain meshes and stores positions alongside exact integer IDs.

- [Pixel rendering](../../../autk-compute/src/pipelines/render/pixels.ts) requests the layer index for each triangle. [Camera sampling](../../../autk-compute/src/pipelines/render/viewpoint.ts) stays with render.
- [Ray scene preparation](../../../autk-compute/src/pipelines/raycast/scene.ts) calls the [triangle BVH builder](../../../autk-compute/src/workspace/stdlib/spatial/indexing/bvh/triangles.ts). The builder preserves each original triangle index while reordering a packed copy. The pipeline uses the feature table to decode ray hits.
- Both BVH builders live in [spatial indexing](../../../autk-compute/src/workspace/stdlib/spatial/indexing/bvh/). They share node encoding and skip links. Construction remains specialized for GPU points and CPU triangles.

## Example 5. Follow a permutation test

[Global Moran’s I](../../../autk-compute/src/algorithms/builtin/spatial/moran.ts) uses [random streams](../../../autk-compute/src/workspace/stdlib/random/random.ts) to shuffle observations on a fixed graph. One statistic function processes the observed column and batches of simulated columns. [Spatial lag](../../../autk-compute/src/workspace/stdlib/spatial/lag.ts) uses the same weighted sum as `gpu.neighborReduce`. See the [PySAL fixture generator](../../../autk-compute/test/algorithms/moran-reference.py) and [browser checks](../../../autk-compute/test/algorithms/moran.webgpu.ts).

## Example 6. Follow a route or a regression

The [two path definitions](../../../autk-compute/src/algorithms/builtin/graph/shortest-path.ts) delegate to [one directed relaxation routine](../../../autk-compute/src/workspace/stdlib/graph/shortest-paths.ts). They differ in source validation. [Linear and ridge regression](../../../autk-compute/src/algorithms/builtin/regression/linear.ts) share fitted state, prediction and diagnostics. The [least squares primitive](../../../autk-compute/src/workspace/stdlib/linear-algebra/least-squares.ts) handles the optional penalty. [Binary logistic regression](../../../autk-compute/src/algorithms/builtin/classification/logistic.ts) uses public maps and reductions. See [all 16 reference checks](ALGORITHM-VALIDATION.md).

## Where to add code

1. Put a new registered method in `algorithms/builtin/<family>/`. Import only the public Compute API from `../../../index`. Register the definition once. Keep the same definition for collection and GPU execution.
2. If an operation is useful independently of its first caller, consider `workspace/stdlib/<family>/`. Expose it through `GpuWorkspace` when algorithm authors need to compose it. Keep packing details and node layouts internal.
3. Keep specialized scene, camera and query behavior in the owning pipeline. Pipelines may call internal standard library and runtime helpers directly. Place dedicated WGSL in the owning directory's `shaders/` folder.
4. Keep device setup and submission in `workspace/runtime/`. Scope temporary allocations to the operation and keep intermediate results on the GPU until the caller requests them.
5. Add tests under the matching [test directory](../../../autk-compute/test/). Add browser cases to [the WebGPU suite](../../../autk-compute/test/webgpu-cases.ts) and a minimal runnable example to [the guide](EXAMPLES.md).

## Verify a change

Run from the repository root. The browser checks require WebGPU. The example runner uses the built package.

```sh
npm run build -w autk-compute
node_modules/.bin/vitest run autk-compute/test
node autk-compute/test/run-webgpu.mjs
node autk-compute/test/run-examples.mjs
```

For a focused check, pass the case path to the runner, for example `node autk-compute/test/run-webgpu.mjs /autk-compute/test/workspace/stdlib/spatial/spatial-index.webgpu.ts`.
