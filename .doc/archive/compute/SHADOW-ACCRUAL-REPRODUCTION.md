# Reproducing Shadow Profiler with Autark

[Worked GPU examples](COMPUTE-CAPABILITIES.md) · [Accuracy measurements](IMPLEMENTATION-REVIEW.md#shadows) · [Application walkthrough](../../../usecases/src/shadows/README.md#how-shadows-are-computed)

**How close are we to the paper?** The application has experimental adapters and controlled tests. The published comparisons remain open.

| Question | Paper method | Current evidence |
| --- | --- | --- |
| What is shaded in this camera view? | Forward accrual on visible ground, roofs and facades | Visible pixel extraction and shared interval projections work in fixtures. The camera-dependent trapezoidal fit still needs validation. |
| How does shade accumulate on the ground? | Inverse accrual on a plane | The inverse adapter has small-scene tests. Check source saturation and spatial error before city-scale use. |
| Who owns the time model? | Hourly intervals, direction reuse and daily measures | Shadows chooses time steps, solar directions and credit policies. Compute provides generic primitives. |

The goal is to reproduce [Miranda et al., Shadow Accrual Maps](https://arxiv.org/abs/1907.04435) and show how a researcher can build the application using public Autark operations. Evaluate two claims independently.

1. **Scientific fidelity.** Can we trace each algorithm to the paper, inspect intermediate results and repeat the comparisons in §8?
2. **Implementation effort.** Can we express the research choices in Shadows while Autark takes care of data access, geometry, GPU execution and interaction? Show the remaining application code and the work delegated to the library.

## One request through the application

A user selects a camera, date range, daily time window and measure. A six-hour query from 9 a.m. to 3 p.m. creates six consecutive hourly intervals per day. Each has 60 one-minute observations. An instant query has one observation. Use the same scene, clock and output geometry for a method and its baseline.

| Stage | Autark provides | Shadows supplies |
| --- | --- | --- |
| Load and prepare | DB reads spatial data. Core provides coordinate transforms, building meshes and feature identity. | Select the snapshot and extent, resolve building keys and heights, rebase metric coordinates and track edits. Preserve offscreen casters. |
| Establish the view | Map supplies the camera and interaction. Compute renders the scene using explicit camera parameters. | Freeze the camera, viewport and scene revision. Associate valid pixels with positions in the same metric frame as the mesh. Identify visible ground and its area per pixel. |
| Evaluate an hour | Compute provides prepared render and ray scenes, GPU buffers, hit processing and ordered reductions. | Choose the published method, solar endpoints, projection rules, source levels and sampling convention. |
| Combine hours | Compute executes reductions on resident data. | Build the direction graph, reuse edge results, stitch daily paths and compute regional measures. |
| Inspect results | Map displays spatial results, Plot shows profiles and UI manages controls and view state. | Select the measure, compare scenarios, invalidate stale results and publish only matching scene and camera revisions. |

The app passes data explicitly. Compute has no dependency on Map, DB, Plot or UI. A test can supply the same camera and mesh without opening a map. Keep the research methods in Shadows so their implementation is visible to someone reading the example.

## The shared result of an hour

Both methods produce one row per valid receiver in a stable pixel order. The columns are shaded minute count, shaded prefix length, longest shaded run and shaded suffix length. The interval carries its observation count. A fully shaded hour has count 60. Preserve the pixel mapping, validity mask and area separately. Missing pixels must never become sunlit samples.

This layout matches the existing [render and ordered mask results](REFERENCE.md). A workspace can retain rows while the next stage consumes them. Read hourly masks for validation, and read final display values and metrics for interactive use. Invalidate cached results when the mesh, view, receiver layout, solar pair, method or numerical settings change.

For example, two hours with 12 shaded minutes at the end of the first and 8 at the start of the second yield a 20-minute continuous shadow if all other minutes are clear. A day boundary between them gives a maximum of 12 and a gross average of 10 minutes per day. This follows [§3.1](https://arxiv.org/pdf/1907.04435#page=3). Test the same cases with forced GPU batch splits.

## Exploration with shadow accrual maps

Follow [§4](https://arxiv.org/pdf/1907.04435#page=4) and [§8.1](https://arxiv.org/pdf/1907.04435#page=7). A camera pixel can see ground, a roof or a facade. Recompute for the viewport as the camera moves.

1. Construct one plane perpendicular to the initial light direction, beyond the visible geometry. Fit the projected view at both endpoints. Project each vertex along both directions, then interpolate on that plane using the paper's tangent ratio.
2. Apply the trapezoidal view-frustum transformation consistently to rasterization and receiver lookup. Keep the comparison depth in a consistent metric along the light ray. Record the forward bias and sweep it separately. The paper gives no numeric forward bias.
3. Rasterize a depth slice per minute, keeping the maximum distance from the plane per texel. Compare each visible point with every slice, then reduce its observations. A 1024² × 60 volume of four-byte depths takes 240 MiB. If a device requires several passes, preserve the plane, global sample indices and partial runs and report the number of passes.

**Reuse and gaps.** The [forward adapter](../../../usecases/src/shadows/src/compute-forward.ts) currently supplies independent directions. [Compute's interval projection](../../../autk-compute/src/pipelines/render/projection.ts) already shares a plane and applies tangent interpolation. Its default endpoint-inclusive spacing uses a denominator of 59 for 60 slices. Pass `includeEnd: false` for a denominator of 60. [Camera pixels and GPU composition](REFERENCE.md#camera-pixels-and-gpu-composition) now support visible surface extraction and a per-slice homography shared by rasterization and lookup. The [WebGPU test](../../../autk-compute/test/pipelines/render/surface.webgpu.ts) checks a sloped triangle and a fixed projective warp. Shadows still needs to construct and validate the trapezoidal fit from its camera. Keep frustum fitting and the choice of warp explicit. A citywide grid plus triangle centroids measures a different population.

**Timing convention to verify.** Section 4 uses a half-open interval and a denominator of n in the formula, while its proof also describes coincident endpoint slices. Start with minute offsets 0 through 59 and the following hour boundary as the second projection anchor. Compare against the inclusive interpretation on a moving edge. Record the convention in every run and never count a shared minute twice.

## Analysis with inverse accrual maps

Follow [§5](https://arxiv.org/pdf/1907.04435#page=5) on visible flat ground. Preserve the mapping between the plane and camera pixels. Include sources outside the selected polygon when computing coverage, then apply the polygon for measurement.

1. Trace from each ground point toward both solar endpoints. Keep the nearest ordered intersections at each end. Start with three levels and the paper's 1 m minimum source distance. Retain building identity for contribution analysis. Two surfaces of one building can occupy separate levels. Define how coincident triangle hits at a seam represent one surface and test it.
2. Map each hit onto the plane along the opposite endpoint direction. Draw the resulting path in both temporal directions, reversing the time index for the backward pass. Clip to valid pixels. Take the union of all levels and directions in a 60-bit mask per receiver.
3. Specify the coverage rule in an independent CPU implementation first. Section 5 describes n bits and n−1 segments. Test a stationary point, both ends, a path crossing multiple cells in a minute and a reversed path. Document the segment boundary and final-bit convention as implementation choices.
4. Reduce the mask into the shared hourly result. Report source truncation, especially near the horizon. Leave the prototype's automatic low-sun replacement disabled during reproduction. Measure errors at those times.

**Reuse and gaps.** The [inverse adapter](../../../usecases/src/shadows/src/compute-inverse.ts) currently groups hits by feature, uses a much smaller minimum distance and changes endpoints every 32 samples. The [shader](../../../usecases/src/shadows/src/shaders/inverse.wgsl) projects each hit separately at the supplied directions. Replace this with segment coverage. The paper uses a spatial grid for traversal. Autark's BVH is a backend substitution. Check ordered hit distances and identities against independent rays before comparing timings.

The following sketch uses existing Compute operations inside a workspace. The segment kernel and seam handling remain to be implemented. The sketch assumes distinct intersection distances, a prepared ray scene, packed origins and uploaded kernel inputs.

```ts
const mask = await gpu.zeros(receiverCount, 2, 'u32');
await scene.scatter(gpu, {
    origins: points,
    sampling: { type: 'directions', directions: [start, end] },
    query: { type: 'all', maxHits: 3 },
    minDistance: 1,
}, {
    inputs: [points, endpoints, view],
    outputs: [mask],
    body: drawTimedSegments,
});
const minutes = await gpu.upload(Uint32Array.from({ length: 60 }, (_, i) => i));
const hour = await gpu.orderedRuns(mask, minutes);
```

The application kernel describes how a hit covers pixels and minutes. Compute handles BVH traversal, bindings, dispatch and run extraction. Allocate the minute order once per workspace. The second word stores minutes 32 through 59. Changing word size or GPU batch capacity must leave the two solar endpoints unchanged.

## Reuse across days and analysis measures

Implement [§6](https://arxiv.org/pdf/1907.04435#page=6) after both hourly methods work independently. Partition the hemisphere into angular bins and verify the maximum separation within a bin is at most 5°. Record the representative rule. Build a directed edge for each hourly pair of bins. The [existing graph](../../../usecases/src/shadows/src/compute-temporal.ts) groups individual samples by distance to an anchor, which can admit two members farther apart than the tolerance.

Compute each unique edge once. Weight its count by occurrence for gross shadow and divide by day count. For continuous shadow, traverse each day's ordered edges, joining suffixes and prefixes across boundaries and propagating fully shaded intervals. Reset at day boundaries and retain the maximum. Release each edge after its final use. Compare reuse with explicit replay of identical representative pairs before measuring the effect of approximation.

For [§7.2](https://arxiv.org/pdf/1907.04435#page=7), integrate shadow fractions over valid ground pixels using their metric areas. Use the selected daily window as the denominator. Apply signed interval weights for the score. Evaluate building contribution separately from the union mask. The paper leaves overlapping credit underspecified. Report a deterministic rule and test overlapping casters in both input orders. First-writer atomic credit is unsuitable for reproducible attribution.

The [hybrid building ray method](https://arxiv.org/pdf/1907.04435#page=12) belongs to future work in §10. Keep it outside the reproduction. Retain the [Manhattan roof comparison](IMPLEMENTATION-REVIEW.md#shadows) as a separate diagnostic of the current renderer.

## Evidence and implementation order

**Infrastructure check.** The [viewport fixture](../../../usecases/test/shadows/shadow-profiler-viewport.webgpu.ts) compares a one-meter wall's moving shadow against its analytical boundary. It composes surface, directional, ray and numerical operations without application-side WebGPU setup. In Chrome 159 on Apple Metal 3, the 800 × 800 view with 1024² depth had 12,523 disagreements in 38.4 million pixel-minute classifications. All were within two screen pixels of a boundary. Maximum duration error was one minute. Rays agreed in all 2.56 million checks at minutes 0, 31, 32 and 59. This fixture uses a synthetic homography and one planar receiver. The Manhattan and frustum-fit experiments remain open.

1. **Freeze a small scene and two baselines.** Store camera, mesh, clock, directions and expected results. Implement per-minute trapezoidal shadow maps and per-minute ground rays. Verify the rays with independent CPU triangle tests. Keep the legacy depth fixture for migration checks.
2. **Reproduce one hour in each mode.** Inspect pixel masks before summary statistics. Compare forward slices with separate projections under the same linear light model, then measure the effect of actual solar motion. Compare inverse results with CPU segment coverage and separately with minute rays. Require exact masks on unambiguous synthetic fixtures, including a run spanning bits 31 and 32. Report boundary disagreements separately.
3. **Add graph reuse and regional measures.** Test two days with shared edges, fully shaded hours, a day break, unequal pixel areas and a building edit. Confirm that two queries with the same inputs give the same measures. Verify camera changes and stale-result cancellation in the browser.
4. **Repeat the [§8.2 experiments](https://arxiv.org/pdf/1907.04435#page=8).** Save the OSM snapshot identifier, geometry counts, seed, cameras, dates, time zone, device, browser, parameters and raw results. Sweep source levels and compare graph representatives with actual directions using the ray baseline. Report absolute shadow-area difference divided by total evaluated area, pixel disagreement and the distribution across views. The paper's mean error below 1% at three levels describes hourly ground area. It gives no roof accuracy bound.
5. **Measure end to end.** Use 10 camera positions and 20 days, 9 a.m. to 3 p.m., 800² output, 1024² depth and five independent runs per case. Report medians including visualization, cold preparation, warm execution, readback, peak memory and pass count. Compare each method to its own baseline on the same device. Repeat the resolution and duration sweeps. Different geometry, viewpoints or hardware limit direct numerical replication.
6. **Show what Autark simplified.** Publish a walkthrough tracing one request to both outputs. Pair the [raw depth fixture](../../../usecases/test/shadows/reference-depth.ts) with the [prepared scene](../../../usecases/src/shadows/src/compute-scene.ts) on equivalent inputs. Inventory device creation, pipeline setup, binding, dispatch, staging, cleanup, application TypeScript and application WGSL. Identify new library work separately. Demonstrate changing source levels and the time window without editing bindings or pipelines. Code size alone cannot establish developer time saved.

Start with the one-hour ground comparison. It exercises ray traversal, a custom GPU operation, resident intermediate data and ordered reductions using the current public API. It also exposes any missing general-purpose operations before expanding Compute's API.
