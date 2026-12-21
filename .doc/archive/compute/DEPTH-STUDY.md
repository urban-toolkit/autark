# Directional depth experiments

[Current accuracy results](IMPLEMENTATION-REVIEW.md#shadows) · [Raw observations](depth-observations.json) · [Compute guide](../../next/05-COMPUTE.md)

**Which comparison do I need?** For agreement with independent CPU rays, start with the [stratified samples](IMPLEMENTATION-REVIEW.md#shadows). This page preserves two earlier experiments. One isolates GPU resource reuse. The other compares the old renderer to prepared scenes.

## Historical device reuse experiment

Device sharing preserved classifications on these inputs. Its effect on Manhattan latency changed sign across runs. Setup alone did not account for the dominant costs.

These are exploratory observations from one machine at revision `276d8265`. Node 26.13.0, headless Chrome 159.0.8154.110, WebGPU adapter reported as Apple, metal-3. This study used temporary variants of the existing code. The raw results and reconstruction protocol below are retained. No production implementation changed.

## Same inputs, different resource lifetimes

| Scene | Triangles | Receivers | Fresh device | Shared device | Shared device and cached pipelines |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chicago | 70,566 | 332,698 | 16.0 ms | 14.4 ms | 14.3 ms |
| Manhattan | 1,435,616 | 1,696,345 | 103.3 ms | 112.8 ms | 111.9 ms |
| Manhattan, reverse rotation and instrumentation | 1,435,616 | 1,696,345 | 116.6 ms | 112.9 ms | 111.1 ms |

Each value is the median wall time for one direction over 11 timed calls per variant. Every variant matched the fresh-device status at **every receiver in all 12 calls** in each run. This tests implementation equivalence. The raster algorithm itself can still disagree with rays.

The timer surrounds the depth function. It includes validation, projection, device access, resource preparation, GPU work, readback, conversion to strings and cleanup calls. It excludes database and scene preparation, normal tests, direction caching, time aggregation and display. Each measurement processes the full receiver set on a cache miss. Neither overall UI latency nor a speedup on other devices can be inferred. Short runs, shared process state, warm-up effects and outliers limit comparisons. The two Manhattan runs also differ in instrumentation and function layout.

### Manhattan phase medians in milliseconds

| Host timing interval | Fresh | Shared | Cached |
| --- | ---: | ---: | ---: |
| Validation, projection, packing and allocation of host arrays | 71.7 | 71.0 | 70.5 |
| Acquire device | 0.5 | 0.0 | 0.0 |
| Check limits, create buffers, copy inputs and create texture | 2.8 | 2.7 | 2.6 |
| Shader and pipeline calls | 0.0 | 0.0 | 0.0 |
| Bind, encode and submit | 0.0 | 0.0 | 0.1 |
| Error checks and wait through staging map | 17.0 | 14.4 | 14.0 |
| Read mapped values into strings, unmap and issue cleanup | 24.3 | 24.1 | 24.0 |

Medians need not add up. Zero indicates a host interval below the clock's effective resolution. Compilation and execution can occur later. No GPU timestamps were used. The final interval includes `Array.from(...)` and destruction calls. Isolate conversion before assigning all of that time to it.

### Memory pressure

With T triangles and R receivers, the current explicit GPU payload is approximately `36T + 24R + 16 + 4 × 4096²` bytes. This counts nonindexed vertex positions, receiver vec4s, output and staging u32s, the bias uniform and a depth32float texture. Manhattan comes to **152.1 MiB** per pass including a 64 MiB depth texture. This is a size calculation excluding driver overhead, other live passes and host memory. The corresponding receiver readback is 6.47 MiB per direction. A byte mask on the CPU alone leaves this transfer unchanged.

One Manhattan byte mask occupies 1.62 MiB. The [app cache](../../../usecases/src/shadows/src/app.ts) holds up to 512 entries, potentially **828.3 MiB** at that size. This is an upper scenario for equal-sized masks, not a measured peak. The active [direction graph](../../../usecases/src/shadows/src/compute-temporal.ts) can also keep references after eviction. Budget by bytes, count unique backing buffers and test streaming or bit packing independently. The application controls eviction and the meaning of cached masks.

## Depth versus rays

The [existing diagnostic](../../../usecases/test/shadows/shadow-profiler-area.webgpu.ts) was rerun on Chicago at 18:07:30 UTC on June 21, 2024. Ground disagreed at 0/128 points and surfaces at 14/128, both before and after orientation. The [older observation](../../next/PAPER-APPS.md#automated-evidence) was 9/128 raw and 7/128 classified on surfaces. The difference has no established cause. The current ground stride is 262,144 / 128 = 2,048, exactly four rows of the [512-wide grid](../../../usecases/src/shadows/src/grid.ts). All 128 indices have column zero.

A second Chicago comparison spread samples over both dimensions and separated surfaces by normal. Each cell below gives **raw disagreements → disagreements after applying the same back-facing rule to both**. The three instants reuse the same locations.

| UTC | Ground, 256 | Roof-like, 128 | Facade-like, 128 |
| --- | ---: | ---: | ---: |
| 14:07:30 | 0 → 0 | 2 → 2 | 7 → 4 |
| 18:07:30 | 0 → 0 | 0 → 0 | 14 → 12 |
| 22:07:30 | 0 → 0 | 1 → 1 | 14 → 11 |
| Combined | 0/768 | 3/384 | 27/384 |

In 26 of the 27 classified facade disagreements, depth reported obstruction and the offset ray missed. Investigate grazing angles, projected texel size, self-intersection, bias and surface sampling. These points are deterministic triangle samples without area weighting. The GPU ray path has its own precision and tolerance limits. Neither the 7.0% disagreement nor the zero ground count estimates citywide accuracy. **Manhattan was tested for parity between variants only.** No independent Manhattan ray comparison was run.

## Reconstruction protocol

1. Use the [WebGPU runner](../../../autk-compute/test/run-webgpu.mjs) and a temporary copy of the [area case](../../../usecases/test/shadows/shadow-profiler-area.webgpu.ts). Keep its five-layer loading, combined bounds, pillar filtering, estimated heights and scene builder. For Manhattan substitute the [Manhattan PBF, area, center and metric CRS](../../../usecases/src/shadows/src/data.ts) in loading, scene construction, grid creation and direction conversion. Input SHA-256 values are below. Import warnings about incomplete or excluded OSM geometry apply to all variants.
2. Append one sample per retained triangle to the 512² ground grid. Use the existing [depth function](../../../usecases/test/shadows/reference-depth.ts) and shader at resolution 4096 with 1 m bias. Keep all vertices, receiver order and the same origin. For shared mode, expose protected `getDevice()` through a local `GpuPipeline` subclass. Remove both device destruction calls for shared modes. For cached mode also retain the shader module and both pipelines on that device. Still rebuild buffers, texture, bindings and projections every call. Run serially with no simulated device loss.
3. For each city start a fresh runner. Use June 21, 2024 at 18:07:30 UTC for warm-up, then hours 13 through 23 inclusive at minute 07 second 30 UTC. At iteration i starting at 0 execute variant indices `(i+j)%3` for j = 0, 1, 2. Compare full status arrays outside the timer. The first run called the original function for fresh and a local variant for shared modes. The second Manhattan run put all three branches in one instrumented function and used `(i+2-j)%3`. Record `performance.now()` at the boundaries above. The first timing and first phase vector per variant in the JSON are warm-up.
4. For Chicago at hours 14, 18 and 22, sample ground at rows and columns `16 + 32k` for k = 0…15. Split surfaces at normal z > 0.5 for roof-like, all remaining samples for facade-like. Within each pool of length N take index `floor((i+0.5)N/128)` for i = 0…127. Run [GPU rays](../../../usecases/src/shadows/src/compute-raycast.ts) on the same triangles after offsetting each point 1 m toward the sun. Compare raw status, then OR each obstruction with `dot(normal, direction) <= 0`. Each JSON error row starts with UTC hour, followed by ground, roof-like and facade-like triples. The last number counts classified depth-only obstructions.

| PBF | SHA-256 |
| --- | --- |
| shadows-chicago.osm.pbf | `77bd20f10953c3edb1c68630922b7d90e8bbd87230bbdf4ade49a6b97483ff90` |
| mnt-administrative-geocode-coastlines.osm.pbf | `27f040739f4b61abce28822c171542c94518ebe1aacc182559dd6e5f86b864f6` |

## Depth migration measurements

One Chrome 159 run on Apple Metal 3 with local PBF data, June 21, 2024 at 18:07:30 UTC, 4096² depth maps and 1 m bias. Timings include host work and readback. The original call creates its own device. Prepared setup includes packing the scene. Timings vary between runs and do not establish a general speedup.

| Dataset | Receivers | Differing raw masks | Original single call | Prepare | First query | Repeat query |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chicago | 332,698 | 8 | 44 ms | 29.1 ms | 11.5 ms | 7.2 ms |
| Manhattan | 1,696,345 | 258 | 147 ms | 186.4 ms | 39.4 ms | 32.5 ms |

The comparison isolates depth classification before normal checks. The new implementation uses f32 projection on the GPU and 24-bit quantized depth. The previous renderer used host projection and a depth32float texture. The monthly 128² ground grid gave the same masks with and without surface receivers at this direction in both cities. Results at other directions may vary.

Agreement with the previous renderer is separate from agreement with geometric rays. In the original test, against 128 sampled ground points and 128 surface points per city, the original renderer had no ground disagreements and 14 Chicago and 16 Manhattan surface disagreements after normal checks. Receiver bias, raster resolution and surface sampling remain limitations. The BVH preparation plus one 256-ray query took 39.8 ms for 70,566 triangles in Chicago and 703.1 ms for 1,435,616 triangles in Manhattan. This includes packing and returning results. The [follow-up review](IMPLEMENTATION-REVIEW.md#shadows) replaces the single-column ground sample with stratified sampling and compares the current renderer against independent CPU rays.

```sh
node autk-compute/test/run-webgpu.mjs /usecases/test/shadows/shadow-profiler-area.webgpu.ts
node autk-compute/test/run-webgpu.mjs '/usecases/test/shadows/shadow-profiler-area.webgpu.ts?manhattan'
node autk-compute/test/run-webgpu.mjs /usecases/test/shadows/shadow-profiler-compute.webgpu.ts
node autk-compute/test/run-webgpu.mjs /gallery/test/compute.webgpu.ts
```
