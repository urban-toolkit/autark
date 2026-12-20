# What should become native to AutkCompute?

[Roadmap](../05-COMPUTE.md) · [Feature sets and reductions](GPGPU-FEATURE-SETS.md) · [Depth measurements](DEPTH-STUDY.md) · [Public exports](../../../autk-compute/src/index.ts) · [Interoperability](../analytical-workflows/MODULE-INTEROPERABILITY.md)

Sections 1–3 record the baseline at `276d8265`. The [release reference](../../../autk-compute/REFERENCE.md#gpu-algorithms) describes the implemented additions. The prepared scene example below uses the new API.

## Recommendation

**Extend ComputeRender with optional object coverage and directional occlusion.** The first answers how much of a set of images an object occupies. The second answers which points have an unobstructed path in a given direction. A third question, which objects block each path, needs different evidence and output.

| Question | Unit of output | Decision |
| --- | --- | --- |
| How often can I see a tower? | Fraction of camera samples per object and viewpoint | Keep `sampleRatio` |
| How large does it appear in the sampled images? | Visible pixels divided by all sampled pixels | Extend `ComputeRender` on request |
| Can each location see a distant source in direction d? | One obstruction bit per receiver | Pilot with `GpuPipeline` and integrate through `ComputeRender` |
| Which buildings intervene? | Closest object or distinct set along each ray | Use `ComputeRaycast` with distinct feature hits |
| How many minutes count, and who gets credit? | Daily statistics and attributed area | Keep research and reporting policy in the application |

The [local experiment](DEPTH-STUDY.md) found no consistent Manhattan speedup from device and pipeline reuse alone. It did find considerable host work per direction. A useful native implementation would let an application submit stable geometry and receivers once, then request geometric observations repeatedly. A wrapper around the existing per-direction setup would leave most of that work in place.

## 1. Capabilities available today

| Public entry point | What the module does | Boundary relevant to Shadows |
| --- | --- | --- |
| [AutkComputeEngine](../../../autk-compute/src/compute.ts) | Delegates `gpgpuPipeline` and `renderPipeline` to instances of the two pipelines | No scheduler for a persistent mesh, a render-to-texture pass and an arbitrary follow-up kernel |
| [ComputeGpgpu.run](../../../autk-compute/src/compute-gpgpu.ts) | Maps feature properties, per-feature arrays and matrices, global values and [packed geometry](../../../autk-compute/src/pack-geometry.ts) into generated WGSL. Collects one scalar or fixed output columns per row under `properties.compute` | Good for a score or a small independent ray test. No public texture binding, retained triangle buffer, variable-length hit list or multi-pass reduction. `runCompute` is protected and buffer oriented |
| [ComputeRender.run](../../../autk-compute/src/compute-render.ts) | Builds Core geometry, uploads it, renders perspective views into tiled textures, depth-tests and aggregates the frontmost labels. Returns a viewpoint collection with `properties.compute.render` | Class pixel shares or sparse object hits. No exported depth image, per-receiver depth comparison, ordered intersections or retained scene across calls |
| [Viewpoint utilities](../../../autk-compute/src/viewpoint.ts) | `generateViewOrigins`, `expandCameraSamples` and `buildCameraMatrices` support camera sampling. The render pipeline also resolves building windows through Core | A camera looking up from each point is a different measurement from parallel rays toward a shared distant source |
| [GpuPipeline](../../../autk-compute/src/compute-pipeline.ts) | Exported abstract base with protected device, buffer, staging, readback, error-scope and alignment helpers | A subclass can already implement a custom render pass and compute pass. It must supply shaders, textures, bind groups, resource lifetimes, limits and workload semantics |

### Constraints that affect a design

- **Geometry.** [Render layer preparation](../../../autk-compute/src/compute-render.ts#L466) handles buildings, polygons, water, parks, surface, roads and polylines. Coordinates must share a planar frame. Core produces packed building meshes and polygon meshes. Compute expands line inputs on the GPU once per layer per run. The description of buffered lines in the [reference](../../../autk-compute/REFERENCE.md#render-geometry-and-map-agreement) is stale. Points can supply viewpoints. Terrain, Map styling and hidden features do not automatically enter the computation.
- **Identity.** Results remain aligned with features. The default object key encodes layer ID and session `autkId` separately, joined by a colon. A non-null `objectIdProperty` value overrides the latter. Duplicate encoded keys within a layer are rejected. For comparisons across loads, validate durable keys explicitly. Dense GPU indices are internal.
- **Capacity.** The render pipeline checks 255 class slots and 65,535 object slots in their respective modes. Object readback has a u32 per batch sample per object. The host also reserves four bytes per viewpoint feature per object, capped at 256 MiB. Sparse output does not make this intermediate sparse. A 1.7 million receiver exposure study should never allocate an object matrix just to return a bit per location.
- **Lifetime.** [The device manager](../../../autk-compute/src/device-manager.ts) shares a device promise and clears it after loss. Render caches pipelines by device and batches samples, while resources for a run are released. GPGPU creates its shader, pipeline and buffers for a dispatch. Reusing a class instance alone does not keep a scene resident.
- **Output validity.** Render merges new metrics into existing render properties. When reusing a result as input, consume only the requested aggregation from a successful run. Keep separate scenario inputs and provenance. A stale field, missing camera or failed workload must never become a zero observation.

## 2. Urbane already uses the right operations

| Workflow | What Urbane supplies | What Compute executes |
| --- | --- | --- |
| [Weighted scoring](../../../usecases/src/urbane/src/compute-score.ts#L95) | Indicator preparation, weights, score formula and attachment to source rows | `ComputeGpgpu` binds `scoreInputs` as `vals`, uploads weights and writes `score` |
| [Road sky exposure](../../../usecases/src/urbane/src/compute-sky.ts) | Road segments, upward camera points, common origin and proposed scene | Class aggregation counts background as sky in a single 64 × 64, 90° upward view per segment. This camera-based proxy does not integrate a hemisphere |
| [Building impact](../../../usecases/src/urbane/src/compute-impact.ts#L143) | Existing and proposed scenes, target removed from both, stable building IDs, eight heights and equal height weights | Object aggregation samples 36 directions per height at 45° field of view and 96 × 96 pixels. Urbane compares both runs in percentage points |

The last workflow looks **outward from the target**. Its 288 images per scene represent 2,654,208 sampled pixels. The 10° azimuth spacing produces overlapping views. Both scene comparisons must retain the same cameras, clipping, geometry policy and origin. A fraction of sampled pixels is sensitive to framing and overlap.

### What the improvement would reveal

Suppose a proposed tower hides most of a landmark but leaves a narrow strip in every previously successful view. In two 8 × 8 images the landmark shrinks from 32 visible pixels per image to one.

| Measurement | Existing | Proposed | Change |
| --- | ---: | ---: | ---: |
| Images with at least one hit | 2/2 | 2/2 | 0 percentage points |
| Share of image pixels | 64/128 | 2/128 | −48.4375 percentage points |

Both results are useful. The current [count shader](../../../autk-compute/src/shaders/render-count.wgsl) increments class pixels but writes 1 for an object hit regardless of its pixel count. The [host reduction](../../../autk-compute/src/compute-render.ts#L1020) cannot recover the footprint. Class counts combine buildings of the same class. Assigning a class per building would misuse layer semantics and hit encoding limits.

**Proposed additive option** on the existing call, with all other parameters unchanged.

```ts
const result = await render.run({
  ...params,
  aggregation: { type: 'objects', coverage: 'tile-pixels' },
})

// Example result for the proposed scene with two 8 × 8 samples
const metric = {
  visible: true,
  sampleRatio: 1,
  coverage: { visiblePixels: 2, totalPixels: 128, fraction: 2 / 128 },
}
```

1. Use the current object slot. In coverage mode increment for each winning pixel. Keep the current binary write on the default path. Count positive slots for `sampleRatio` and sum their values for coverage across batches. The denominator includes background and excludes unused atlas tiles.
2. Bound per-tile counters, accumulate totals safely on the host and revise the memory guard for additional storage. A dense Float64 total alongside the u32 hit count would triple host bytes for that table. Measure contention and consider sparse totals. Verify sum of object pixels ≤ rendered pixels.
3. Keep sparse object output. A known included object with no hits contributes zero when `sampleCount > 0`. Track scene exclusion, rejected geometry, zero samples and errors separately. For unequal sample counts, distinguish a pooled pixel fraction from Urbane's equal-height average.
4. Compare both metrics side by side. Preserve the current default and its strict one-percentage-point threshold. Reassess thresholds independently before applying them to coverage. Test thin edges, partial clipping, occlusion, overlapping layers, empty views, redraws and forced batch splits. Neither metric measures physical facade area.

## 3. What Shadows actually runs

The [application](../../../usecases/src/shadows/src/app.ts) has two independent analytical paths. Searching the bundle for a Compute import overstates production use.

### A. Area, scenario comparison and monthly profile

1. [Load Manhattan](../../../usecases/src/shadows/src/db.ts), filter pillars, estimate missing heights and [prepare the scene](../../../usecases/src/shadows/src/geometry.ts). The app reprojects to EPSG:32618, rebases, calls Core's building triangulator, expands indexed geometry into JavaScript triangle objects and assigns a durable source ID. Surface samples use triangle centroids, normals and area, excluding downward faces and degenerate triangles.
2. [Compute area shadows](../../../usecases/src/shadows/src/compute-shadow.ts) combines a 512² ground grid with surface samples. Monthly analysis uses a 128² ground grid and 30-minute steps. It still builds the surface samples. Before omitting them, test the effect on projection bounds and output. The depth pass fits its projection to the receiver set.
3. [Direction graph](../../../usecases/src/shadows/src/compute-temporal.ts) groups daytime directions and reuses masks. The app supplies a cache even when angular tolerance is zero. Each cache miss calls [custom depth code](../../../usecases/test/shadows/reference-depth.ts). The direct fallback also injects that depth code into [accrual](../../../usecases/test/shadows/reference-accrual.ts), overriding the default ray tracer.
4. For each direction, the CPU projects receivers and triangles, fits receiver XY bounds with a guard pixel, includes both sets in the depth interval, and packs arrays. A new device rasterizes a 4096² orthographic depth map. A [compute pass](../../../usecases/test/shadows/reference-depth.wgsl) compares each receiver with one depth texel using a normalized 1 m bias. The app reads u32 results, converts to status strings and then builds masks. The device is destroyed.
5. The app combines obstruction with `dot(normal, towardSun) <= 0`. It weights masks by occurrence count for mean daily gross minutes, replays ordered samples for the longest continuous run, resets across nights and days, and area-weights surfaces by building. It creates raster bands, compares revisions and computes ROI statistics.

**Compute ownership today:** Core supplies geometry. The live depth loop contains its own WebGPU implementation. A matched replacement can start at the direction evaluator and leave both aggregation paths independently testable.

### B. Which buildings caused the obstruction?

[Interactive attribution](../../../usecases/src/shadows/src/app.ts#L440) takes ground cells inside the ROI, deterministically subsamples to at most 140 receivers, adjusts area weights and uses 30-minute steps for intervals. [The asynchronous CPU path](../../../usecases/src/shadows/src/compute-attribution.ts#L44) filters potential casters, groups triangles into building bounding boxes, tests rays and counts distinct source IDs. Nearest assigns one contributor. Overlap credits every intersected source once, so shares can sum above 100%. The area renderer and attribution can differ in method, sample positions and time resolution.

Consider a ray from a receiver toward a distant source that intersects A at 5 m and B at 20 m. A depth map rendered from the source side can store B. The receiver's nearest obstruction is A. The overlap set is {A, B}. A binary depth answer suffices for occupancy. Even adding a source ID to the depth texture cannot recover both attribution rules. Removing A may leave B obstructing the same ray, so credited area and marginal removal impact also differ.

### C. Keep the comparison implementations distinct

| Path | Current role | What to reuse |
| --- | --- | --- |
| [Instant](../../../usecases/src/shadows/src/compute-raycast.ts) and [preview](../../../usecases/src/shadows/src/grid.ts) | Small-scene GPU ray reference using `ComputeGpgpu`. Encodes receiver rows and sends flattened triangles to a brute-force kernel | Keep for comparisons. Cost grows with receivers × triangles per direction. The scalar source index and repeated packing constrain scale |
| [CPU reference](../../../usecases/src/shadows/src/geometry.ts) | Independent triangle test for small fixtures | Preserve as an oracle when moving work to Compute |
| [Forward](../../../usecases/src/shadows/src/compute-forward.ts) | Experimental multi-slice atomic depth volume and run summaries | Test batching and reductions separately from changing the underlying projection |
| [Inverse](../../../usecases/src/shadows/src/compute-inverse.ts) | Experimental endpoint rays, bounded source levels and occupancy masks on a planar grid | Validate its restrictions before expanding beyond the research app |

The forward and inverse implementations manage their own devices. Neither drives the live area workflow. Replacing depth with one of them during a resource refactor would make differences hard to attribute.

## 4. A generic native operation

**Directional occlusion** asks whether geometry blocks a path starting at each receiver and extending toward a common distant direction. This also fits line of sight to a distant transmitter or visibility of a distant landmark approximated by a common bearing. It does not model radio propagation. A nearby tower requires converging finite segments and a distance limit. A pedestrian camera needs perspective sampling. Use those distinctions to decide when to reuse the operation.

| Design | Assessment |
| --- | --- |
| One perspective view per receiver via `ComputeRender` | Changes the measurement and repeats rasterization for each location. One orthographic pass can serve all receivers for a direction |
| One `ComputeGpgpu` row per receiver scanning triangles | Good independent prototype. The Manhattan fixture would imply about 2.44 trillion receiver-triangle pairs per direction without pruning |
| A general public shader graph or raw GPU device API | The existing protected helpers already support experiments. Low-level graph orchestration would still leave every app implementing projection, comparison and validation |
| A prepared directional query with a small typed result | Recommended prototype. One shared mesh, explicit point order and a geometric answer. Keep resource ownership private |

### Prepared scene usage

Use a local subclass of `GpuPipeline` for experiments. The public entry point is `ComputeRender.prepare`. This sketch shows the intended responsibility boundary. It does not require a new engine, subscriptions, a DB or a Map.

```ts
// Both collections are in the same projected meter frame.
// Receiver features are Points with finite XYZ coordinates and distinct autkIds.
const scene = await new ComputeRender().prepare({
  layers: [{ id: 'context', type: 'buildings', collection: buildings }],
  coordinateOrigin: origin,
  receivers: receiverPoints,
})

const classify = (direction: Vec3, signal?: AbortSignal) => scene.run({
  sampling: { type: 'directions', directions: [direction] },
  biasMeters: 1,
  resolution: 4096,
  signal,
})

try {
  for (const direction of directions) {
    if (direction[2] <= 0) {
      recordNight()
      continue
    }
    const { blocked } = await classify(direction, signal)
    const mask = blocked!.map((value, i) =>
      value || dot(normals[i], direction) <= 0 ? 1 : 0
    )
    recordDaytimeMask(mask)
  }
} finally {
  await scene.dispose()
}
```

For Shadows the loop belongs inside its existing scheduling logic. On a cache hit, skip classification. The app can retain the scene across calls while geometry remains stable. Refresh receiver buffers whenever the layout changes. Do not duplicate its direction graph. The graph's daytime callback can reuse the same classifier during the scene lifetime.

```ts
async function evaluateDirection(direction: Vec3) {
  const { blocked } = await classify(direction, signal)
  signal?.throwIfAborted()
  if (!blocked) throw new Error('Expected a single-direction mask.')
  for (let i = 0; i < blocked.length; i++) {
    if (dot(normals[i], direction) <= 0) blocked[i] = 1
  }
  return blocked
}
```

### Contract to validate before publication

- **Inputs and identity.** Use the existing `RenderLayer` shape for supported collections and validate capabilities explicitly. Start with building meshes and indexed triangles. Preserve top-level session `autkId` values. Return an owned `Uint8Array` in exact receiver order with a single stable mapping to receiver IDs. No implicit filtering or reordering. Use application-owned durable keys for reloads. A triangle centroid is a sample of a building, not another building with the same `autkId`.
- **Dense workloads.** Do not materialize 1.7 million GeoJSON point features to run Shadows. Prototype a packed input internally using Core XYZ positions, indices and component ranges, plus local receiver triples and a separate mapping to grid cells or surface owners. The application can keep its existing collections for inputs and outputs. Validate equivalence with the collection adapter on small cases. Publish an additional packed overload only if necessary. Never route raw slots through selection APIs as feature IDs.
- **Geometry.** Normalize finite nonzero directions from receiver toward source. Allow horizontal and downward directions. Return 0 for unobstructed and 1 for blocked. Do not infer night, a back-facing policy, or a source ID from the mask. Reject invalid coordinates, incompatible frames and negative bias. Define empty receivers as empty output and explicitly empty occluders as all clear. Invalid supplied layers must produce diagnostics, not an apparently successful clear scene.
- **Precision.** Rebase in double precision before f32 conversion. Use a common frame for comparable scenes. Freeze receiver ordering and projection bounds across receiver chunks. Refit for each direction with a stable basis near vertical. Clear depth every pass. Keep the baseline projection and bias first. A changed fit, moved vertex math or different rounding requires a separate parity test. When comparing scenarios, make changes in bounds explicit.
- **Resources.** Cache only device-compatible pipelines and immutable local coordinates. A different direction invalidates projected coordinates. Update the per-direction transform, depth range and bias. Check texture, buffer, storage-binding and workgroup limits. Reject unsupported layouts before submission. Never silently lower resolution. Use synchronous error scopes around encoding and submission. Shared devices belong to Compute. A query destroys only owned resources.
- **Lifecycle.** Snapshot inputs at preparation. Serialize access to shared scratch buffers. Return independent masks that callers may cache or modify. Reject new work after disposal, wait for submitted work and allow repeated disposal. On abort, stop scheduling, discard stale results and drain submitted work before reuse. On device loss invalidate the session and require preparation again. App revision checks still guard publication.
- **Caching.** The application owns analytical validity. Key masks by geometry and receiver revisions, direction, frame, projection policy, resolution, bias and algorithm version. Include normals and facing policy when caching classified masks. Retain the existing quantization only as an explicit approximation. Different time windows can share raw observations.

### What moves and what stays

| Responsibility | Owner | First change |
| --- | --- | --- |
| Building part interpretation and exposed mesh | Core | Compare the [local tag interpreter](../../../usecases/src/shadows/src/data.ts) with [resolveBuildingParts](../../../autk-core/src/building-feature.ts). Cover malformed and inherited tags before migrating. Keep the statistical height estimate in Shadows |
| Mesh preparation | Core and Compute | Reuse [buildPackedMesh](../../../autk-core/src/triangulator-buildings.ts#L56) and component ranges. Preserve source-to-triangle ownership. Check parity against current scene triangles before removing the expanded copy. CPU attribution still needs access to geometry |
| Receiver sampling | Application initially | Keep grid bounds, sample density and roof/facade weighting explicit. Consider a Core triangle centroid, area and normal helper if a second consumer needs the same convention |
| Projection, depth, point comparison, GPU lifetime | Compute after validation | Replace the body of the depth adapter in both area paths. Keep a reference path in tests |
| Calendar, time zone, true north, day filtering, direction clustering, scenario edits, ROI and visualization | Shadows | Supply directions, normals, weights and revision policy. Produce application-owned collections, rasters and selections |
| Repeated binary observations | Shadows initially | If profiling warrants it, evaluate generic weighted sums and longest-run reductions with explicit ordered samples and reset boundaries. Gross weights alone cannot reconstruct a continuous run |
| Nearest and all-hit geometry | Separate candidate for Compute | Validate CPU and accelerated ray queries against small known scenes. Shadows selects attribution rules, effective cell area and reporting |

### A second candidate, only after the depth study

A generic ray query takes origins, directions and distance bounds. Start with closest hit, distance and stable owner mapping. An all-hit variant needs ordered receiver offsets into a packed list of distinct owners, bounded memory and explicit overflow behavior. Deduplicate multiple triangles of the same owner, define deterministic equal-distance ties and preserve layer identity. Distinguish no hit from incomplete results. Test two overlapping blockers, repeated parts, self-hits, a horizontal ray, removal of the nearest object and a finite endpoint. Compare against the [existing attribution code](../../../usecases/src/shadows/src/compute-attribution.ts) before considering an acceleration structure. The 140-receiver pilot may favor CPU traversal. Measure full setup and query cost before choosing a GPU backend.

## 5. Validation for Urbane and Shadows

These checks supplement the [A–I roadmap](../05-COMPUTE.md#implementation-roadmap). The numbers identify experiments within this review.

| Order | Experiment | Evidence for proceeding |
| --- | --- | --- |
| 1 | Pin current semantics | Synthetic walls, openings, roofs, zero samples and multi-part IDs. Preserve both direct and cached area paths and the existing Urbane reports |
| 2 | Implement the optional camera metric independently | Known pixel counts and conservation, identical default results and keys, batch equivalence, bounded memory and measured overhead |
| 3 | Replace per-direction status strings with owned byte masks in a Shadows pilot | Exact mask equality at every receiver, unchanged daily metrics and scenario deltas. Measure host conversion separately. Keep u32 readback initially |
| 4 | Prepare a packed scene and fixed receiver arrays once | Verify geometry and order. Measure host time, uploads and peak bytes. Compare the same CPU projection first, then evaluate GPU transforms separately. Avoid retaining two full scene copies |
| 5 | Validate projection quality independently | Ground, roofs and facades at multiple elevations in both cities, including grazing angles and thin blockers. Sweep bias and resolution. Report raw and classified disagreements, false positives, false negatives and area-weighted changes |
| 6 | Decide whether to export | Require a second real consumer, a smaller app integration, stable semantics and repeatable benefit under realistic memory limits. Test cold and warm p50/p95, cancellation, loss, disposal and edits. Otherwise retain the local subclass |
| 7 | Investigate source queries separately | Measure receiver and candidate counts, compare nearest and overlap contributions and verify union and marginal calculations before expanding the public API |

The [measurements](DEPTH-STUDY.md) support steps 3 and 4 as experiments. Device reuse alone does not justify a new public API. A successful pilot should let an application describe its geometry, query locations and directions without owning a shader, a GPU device or a readback loop.
