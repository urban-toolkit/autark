# 5. Compute roadmap

[Takeaways](AUTARK-TAKEAWAYS.md) · [Urbane](AUTARK-USAGE.md#urbane) · [Shadows](AUTARK-USAGE.md#shadows) · [Next — UI](06-WORKSPACE-UI.md)

## Architecture and status

**Three execution modes.** Use `ComputeGpgpu` for feature and numerical operations, `ComputeRender` for raster measurements and `ComputeRaycast` for geometric intersections. All three support workflows without application-side WebGPU setup. The [raycasting reference](../../autk-compute/REFERENCE.md#raycasting) and [interactive gallery example](../../gallery/src/autk-compute/raycast.ts) cover the new mode.

[ML and extensibility](compute/ML-AND-EXTENSIBILITY.md) · [Feature sets and reductions](compute/GPGPU-FEATURE-SETS.md) · [Capability and application review](compute/COMPUTE-CAPABILITIES.md) · [Depth study](compute/DEPTH-STUDY.md) · [Raw observations](compute/depth-observations.json)

The capability audit and initial depth measurements are complete. Groups A–I define this release. Group J is future catalog work. The implementation on `feat/compute-analytics` covers Groups A–I. The [public reference](../../autk-compute/REFERENCE.md#gpu-algorithms) is the API contract. Forward and inverse accrual remain experimental. Wider performance and accuracy comparisons are still open.

| Mode | Previous behavior | Release additions |
| --- | --- | --- |
| `ComputeGpgpu` | One result row per feature, with mapped attributes, geometry and shared globals | Group and collection outputs, related feature sets, parallel reductions and matrix operations |
| `ComputeRender` | Perspective camera sampling, class pixel shares and object hit ratios | Object pixel coverage, orthographic depth, receiver occlusion and ordered directional samples |
| `ComputeRaycast` | Application-owned intersection queries | Reusable BVH, any, closest and distinct multi-hit queries, segment bounds and WGSL processing |

All modes share internal device access, buffer management, indexing, geometry preparation, batching and compatible reductions. Core owns shared data formats, session identity and mesh construction. Applications choose relationships, coordinate systems, analytical policies and propagation. No other Autark package is required by Compute.

## Implementation roadmap

| Group | Deliverable | Evidence required to close |
| --- | --- | --- |
| **A — Shared GPU infrastructure** | Keep buffers resident across kernels and iterations, with explicit readback and cleanup | Preserve existing results. Test loss, cancellation, cleanup and repeated runs. Measure host preparation, readback and peak memory |
| **B — Feature sets and groups** | Add optional [execution scopes](compute/GPGPU-FEATURE-SETS.md) and support static Core ID membership and dynamic GPU assignments | Check default behavior, result cardinality, provenance, overlapping sets, empty sets and reordered inputs |
| **C — Parallel reductions** | Support explicit map and reduce operations across groups and collections | Compare sums, means, extrema, counts and Boolean results against CPU references across forced batch splits |
| **D — Algorithm extensions** | Shared registration, inspection, verification and a public GPU execution context | Third-party and built-in algorithms use the same contract |
| **E — ML pilots** | Standardization, descriptive statistics, K-means and linear regression, including portable fitted parameters | Test training, transformation, prediction and numerical agreement |
| **F — Object pixel coverage** | Extend object aggregation and pilot both visibility metrics in Urbane | Preserve hit ratios and verify pixel conservation and known projected areas |
| **G — Orthographic occlusion** | Prepare geometry once and classify receivers for a direction in `ComputeRender` | Match existing masks first. Compare ground, roof and facade results independently against rays |
| **H — Multiple directions and depth volumes** | Batch directional samples, evaluate interval projections and reduce ordered observations on the GPU | Respect memory limits, preserve order and reconstruct runs across batch boundaries |
| **I — Shadow Accrual Maps integration** | Exercise forward rendering and inverse ray computation in Shadows | Compare with independent references and the current live workflow. Document algorithmic differences, errors and costs before changing defaults |
| **J — Catalog expansion** | Additional statistics, regression variants, classification, PCA and spatial methods | Future releases after validating the four pilots |

[GpuWorkspace](../../autk-compute/src/runtime/workspace.ts) extends the existing pipeline helpers. The initial device and pipeline comparison preserved classifications but showed no consistent Manhattan speedup. Prioritize packed scene preparation and typed masks. Collect evidence before expanding the public API.

## Groups A–C. Computation over feature sets

Separate the rows receiving results from those available to the shader. Keep `feature` as the default, use `group` or `collection` for aggregate results and use `feature-set` to read related rows while preserving primary identities. Applications may supply relationships from DB or another source. Keep ordinary SQL queries in DB when they already answer the question.

The [full proposal](compute/GPGPU-FEATURE-SETS.md) includes TypeScript and WGSL examples, compact member offsets, GPU execution strategy, reduction semantics and Shadows integration.

## Groups D–E. Extensible parallel algorithms

The [registry](../../autk-compute/src/algorithms/registry.ts) exposes the same public execution context to built-ins and application definitions. Use `AutkComputeEngine.run` for a named analysis or `fit` for a reusable model. The [ML report](compute/ML-AND-EXTENSIBILITY.md) covers the four pilots and numerical limits.

[Real GPU tests](../../autk-compute/test/analytics.webgpu.ts) compare grouped reductions, composed algorithms, model replay and multi-batch directional results. [Contract tests](../../autk-compute/test/analytics.test.ts) cover registration, provenance, invalid input and projection boundaries.

## Findings from the initial audit

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Urbane needs per-object projected pixel coverage | Missing library capability | Add an optional `autk-compute` metric. The current sample ratio counts views with hits and behaves according to that definition. |
| Shadows recreates depth resources per direction | Application implementation opportunity · prospective optimization | The initial `GpuPipeline` comparison is documented. Measure host preparation and result conversion next. |
| A reusable depth session could help future analyses | Experimental implementation | Verify the prepared directional scene on additional applications before promoting it to a default. |
| Direction clustering, accrual and attribution | Application responsibility | Keep research policies in Shadows and validate modeling differences independently of resource management. |

## Baseline applications at `276d8265`

[Urbane](../../usecases/src/urbane/src/compute-score.ts) delegates weighted scoring to `ComputeGpgpu` and [sky sampling](../../usecases/src/urbane/src/compute-sky.ts) to `ComputeRender`. The app selects the inputs and interpretation. The toolkit handles data binding and execution. [Shadows](../../usecases/src/shadows/src/geometry.ts) reuses core meshes but [runs depth](../../usecases/src/shadows/src/compute-shadow.ts) in both live area branches. Its [instant comparison](../../usecases/src/shadows/src/compute-raycast.ts) uses `ComputeGpgpu`. The reference import in the initial bundle overstates live adoption.

**Baseline API example.** This reduced Urbane configuration assumes a unique `urbaneId` on every input building and prepared viewpoint features. The app supplies eight heights, and the renderer samples 36 directions at each.

```ts
import { ComputeRender } from '@urban-toolkit/autk-compute'
import type { FeatureCollection } from 'geojson'

export function visibility(buildings: FeatureCollection, eyes: FeatureCollection) {
  return new ComputeRender().run({
    layers: [{
      id: 'buildings', type: 'buildings', collection: buildings,
      objectIdProperty: 'urbaneId'
    }],
    viewpoints: { collection: eyes, sampling: { directions: 36 } },
    camera: { fov: 45, clip: { near: 1, far: 1500 } },
    aggregation: { type: 'objects' },
    tileSize: 96
  })
}
```

## Group F. How much of the image does an object cover?

The [count shader](../../autk-compute/src/shaders/render-count.wgsl#L47) increments class counts for visible pixels. By default, each object gets a flag in an object-by-sample buffer. With coverage enabled the shader counts pixels in that slot. The [CPU reduction](../../autk-compute/src/compute-render.ts) counts positive samples in both modes and sums visible pixels when requested.

Use a synthetic pair of 8 × 8 tiles per viewpoint. Assume both walls appear in both tiles and contribute the following visible pixels after depth testing.

| Object | Pixels in each tile | Samples with a hit | Existing sample ratio | Pixel fraction |
| --- | --- | ---: | ---: | ---: |
| Thin edge | 1 and 1 | 2 | 100% | 2 / 128 = 1.5625% |
| Wide facade | 32 and 32 | 2 | 100% | 64 / 128 = 50% |
| Hidden wall | 0 and 0 | 0 | Absent from sparse result | Absent, read as zero for a known object |

**Release API.** Preserve the current object aggregation and sparse key format. The new option requests additional fields per viewpoint. Denominators include all rendered pixels, including background. This definition measures projected image area. It makes no claim about hemispherical exposure or total surface area.

```ts
type ObjectAggregation = { type: 'objects'; coverage?: 'tile-pixels' }
type ObjectMetric = {
  visible: true
  sampleRatio: number
  coverage?: { visiblePixels: number; totalPixels: number; fraction: number }
}
export const coverageMode: ObjectAggregation = {
  type: 'objects', coverage: 'tile-pixels'
}
export function percent(metric: ObjectMetric): number {
  if (!metric.coverage) throw new Error('Pixel coverage was not requested')
  return 100 * metric.coverage.fraction
}
```

Only interpret absence as zero for an object known to have been included in a successful run. Missing scene input and failed sampling should remain distinguishable. When combining viewpoints, sum numerators and denominators if their sample counts differ.

**Implementation and validation**

1. Pin the current hit metric, encoded object keys and sparse output with [render tests](../../autk-compute/test/render-webgpu-cases.ts). Add known visible, hidden and partially clipped fixtures.
2. In coverage mode, increment the existing per-sample object slot for each passing pixel. Preserve binary flags on the default path. Retain positive-sample counting and accumulate pixel totals separately across batches. Check per-tile counter bounds and use a sufficiently wide host accumulator for totals.
3. Verify that each sample's summed visible object pixels never exceeds its area. Compare single-batch and split-batch totals. Test duplicate identifiers, multiple layers and zero samples. Measure atomic contention and readback cost.
4. Show both metrics on fixed [Urbane viewpoints](../../usecases/src/urbane/src/compute-impact.ts) in a pilot. Keep labels and baselines distinct. Switching the default metric requires separate scientific validation.

## Group G. Directional occlusion in ComputeRender

The [former depth routine](../../usecases/test/shadows/reference-depth.ts) allocated a new device per direction. The [prepared scene](../../autk-compute/src/render/directional.ts) shares geometry and receivers. [Shadows](../../usecases/src/shadows/src/compute-scene.ts) retains one scene configuration and releases it when the geometry or grid changes.

The [public pipeline base](../../autk-compute/src/compute-pipeline.ts) already provides protected device access, staging buffers, readback and error scopes. Compute owns the prepared scene lifecycle. Never destroy a borrowed device. Dispose only owned resources and rebuild them after [device loss](../../autk-compute/src/device-manager.ts).

The [prepared render example](compute/COMPUTE-CAPABILITIES.md#4-a-generic-native-operation) keeps daylight policy in the app. Prepare stable geometry once, retain compatible receiver buffers and update the projection for each direction. Validate the contract on another workload before publishing it.

Define one status byte per receiver in input order. Use 0 for unobstructed and 1 for occluded. Shadows handles below-horizon directions before classification. Validate finite XYZ triples, triangle index bounds, nonzero direction and device limits. Serialize calls while buffers are shared. Disposal waits for submitted work, rejects new calls and is idempotent. Replace the session when the scene revision changes.

**Further validation.** Extend the [initial comparison](compute/DEPTH-STUDY.md) with packed geometry and typed masks, preserving directions, receiver order, bias and meshes. Record setup, projection, uploads, submission, readback and peak allocations. Compare classifications independently for ground, roofs and facades. First require agreement with the current depth algorithm, then compare both against ray references. The [previous diagnostic](PAPER-APPS.md#automated-evidence) already found surface disagreements. Reusing resources cannot resolve a modeling error. Keep direction clustering, accrual periods and caster attribution in Shadows.

## Group H. Multidirectional rendering

Treat projection, sampling, measurement and reduction as separate choices. Validate supported combinations. A single orthographic direction can yield a mask. An ordered sequence can yield counts and longest runs. An interval additionally requires a validated interpolation model.

```ts
// Prepared scene for a directional interval with equal-duration samples.
const scene = await new ComputeRender().prepare({ layers, receivers, coordinateOrigin })
try {
  const result = await scene.run({
    sampling: { type: 'directional-interval', start, end, samples: 60 },
    biasMeters: 1,
    resolution: 4096,
  })
  reportDurations(result.count, result.longestRun, minutesPerSample)
} finally {
  await scene.dispose()
}
```

A 4096² depth slice at four bytes per texel occupies 64 MiB. Sixty slices require 3.75 GiB before other resources. Bound the batch size by device limits and available budget. Carry prefix, suffix, length and longest run across consecutive batches. Never bridge an application-defined day or night boundary. Only convert counts to minutes by multiplication for equal-duration samples.

## Group I. Shadow Accrual Maps

Use [the original paper, sections 4 and 5](https://arxiv.org/pdf/1907.04435) to distinguish the algorithms. Keep the [original depth implementation](../../usecases/test/shadows/reference-depth.ts) as a baseline.

- **Forward.** The [Shadows adapter](../../usecases/src/shadows/src/compute-forward.ts) uses instanced per-direction projections. Compute also supports a common plane with interpolated endpoint projections through `directional-interval`. Select `method: 'forward'` in [area queries](../../usecases/src/shadows/src/compute-shadow.ts) to use the actual sampled directions. Verify time-step conventions and intermediate depth slices. A single instanced pass alone does not establish equivalence.
- **Inverse.** [Inverse accrual](../../usecases/src/shadows/src/compute-inverse.ts) traces bounded sets of distinct features through `ComputeRaycast`, projects hits through a custom shader and resolves packed occupancy using `GpuWorkspace.orderedRuns`. It reads final counts after all intervals. The independent interactive attribution path retries truncated sets.
- **Application responsibilities.** Shadows supplies solar directions, interval segmentation, temporal ordering, clustering, scene revisions and attribution policy. Compare unclustered observations before enabling approximations. Keep the two experimental algorithms opt-in until accuracy and performance are established.


### Evidence from Chrome on Apple Metal 3

The [forward tests](../../usecases/test/shadows/shadow-profiler-forward.webgpu.ts) compared eight directions against conventional depth maps for six ground and roof samples. Gross and continuous results were within one sample of the baseline. Splitting the directions into three batches gave identical results to one batch. An opt-in area query produced both a 4 × 4 raster and two building records.

The [inverse tests](../../usecases/test/shadows/shadow-profiler-inverse.webgpu.ts) reported 2.90% total error against the CPU ray reference on one fixture at three source levels. A separate saturation case flagged 89 traces at three levels and cleared at five. These results apply to the fixtures. Wider comparisons are required before promoting either method to the default.

## Raycasting and Shadows integration

| Step | Implementation | Evidence |
| --- | --- | --- |
| A–B | [ComputeRaycast](../../autk-compute/src/compute-raycast.ts) accepts Core layers or local meshes. A CPU-built [BVH](../../autk-compute/src/raycast/bvh.ts) preserves original triangle, part and feature identities. | [Hierarchy tests](../../autk-compute/test/raycast.test.ts) cover coincident centroids, invalid inputs and part ownership. |
| C–F | [WGSL traversal](../../autk-compute/src/shaders/raycast.wgsl) supports any, closest and bounded multiple hits, direction lists, finite target segments and custom scalar processing. | [WebGPU tests](../../autk-compute/test/raycast.webgpu.ts) exercise parallel slabs, ordering, truncation, observer IDs and custom WGSL. |
| G | Prepared render and ray scenes support GPU-resident output via `runGpu`. Hit scatter and ordered bitmask scans run in a workspace. | [Numerical composition](../../autk-compute/test/analytics.webgpu.ts) and [inverse projections](../../usecases/src/shadows/src/compute-inverse.ts). |
| H | Shadows uses ComputeRender for area, scenarios and monthly profiles, ComputeRaycast for attribution, and ComputeGpgpu for long timelines. The app retains solar and time policies. | [Integration tests](../../usecases/test/shadows/shadow-profiler-compute.webgpu.ts) check overlap retries, nearest credit, caching, midnight and 32-bit boundaries. |
| I | Paired measurements are below. | Additional hardware, low sun angles and city-scale temporal sweeps remain open. |
| J | [Gallery examples A10–A18](../../gallery/src/autk-compute/README.md) cover the three execution modes, grouped analytics, matrix operations, the algorithm registry and model reuse with local NYC datasets. | [Interactive smoke test](../../gallery/test/compute.webgpu.ts). |

### Shadows application organization (Group G)

Completed separately from Compute Group G above. The [Shadows walkthrough](../../usecases/src/shadows/README.md#reading-the-application) follows a query from a shared URL or button click to the map and plots. The app owns sampling policy, scene revisions and interpretation. Compute owns WebGPU resources and execution. The [inverse projection](../../usecases/src/shadows/src/shaders/inverse.wgsl) is the only application shader. The [test directory](../../usecases/test/shadows/) holds the original GPU baselines and independent CPU references.

[Browser tests](../../usecases/test/browser/shadows-analysis.browser.ts) cover restoring a period, repeating it manually and discarding canceled results. [Scenario tests](../../usecases/test/browser/shadows-scenarios.browser.ts) check invalidation after edits.

### Depth migration measurements

One Chrome 159 run on Apple Metal 3 with local PBF data, June 21, 2024 at 18:07:30 UTC, 4096² depth maps and 1 m bias. Timings include host work and readback. The original call creates its own device. Prepared setup includes packing the scene. Timings vary between runs and do not establish a general speedup.

| Dataset | Receivers | Differing raw masks | Original single call | Prepare | First query | Repeat query |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chicago | 332,698 | 8 | 44 ms | 29.1 ms | 11.5 ms | 7.2 ms |
| Manhattan | 1,696,345 | 258 | 147 ms | 186.4 ms | 39.4 ms | 32.5 ms |

The comparison isolates depth classification before normal checks. The new implementation uses f32 projection on the GPU and 24-bit quantized depth. The previous renderer used host projection and a depth32float texture. The monthly 128² ground grid gave the same masks with and without surface receivers at this direction in both cities. Results at other directions may vary.

Agreement with the previous renderer is separate from agreement with geometric rays. Against 128 sampled ground points and 128 surface points per city, the original renderer had no ground disagreements and 14 Chicago and 16 Manhattan surface disagreements after normal checks. Receiver bias, raster resolution and surface sampling remain limitations. The BVH preparation plus one 256-ray query took 39.8 ms for 70,566 triangles in Chicago and 703.1 ms for 1,435,616 triangles in Manhattan. This includes packing and returning results.

```sh
node autk-compute/test/run-webgpu.mjs /usecases/test/shadows/shadow-profiler-area.webgpu.ts
node autk-compute/test/run-webgpu.mjs '/usecases/test/shadows/shadow-profiler-area.webgpu.ts?manhattan'
node autk-compute/test/run-webgpu.mjs /usecases/test/shadows/shadow-profiler-compute.webgpu.ts
node autk-compute/test/run-webgpu.mjs /gallery/test/compute.webgpu.ts
```
