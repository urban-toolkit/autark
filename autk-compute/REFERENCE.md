# `@urban-toolkit/autk-compute` — Technical Reference

Detailed API contracts, behavior notes, and edge cases for `@urban-toolkit/autk-compute`. For installation, quick start, and full documentation, see [README.md](README.md) and [autarkjs.org](https://autarkjs.org/).

If the GPU rejects the pass, `gpgpuPipeline` (and `ComputeGpgpu.run`) rejects with an `Error` whose message names the GPU error type (`validation`, `out-of-memory` or `internal`) and includes the GPU's own message, for example for a `wgslBody` that does not compile, a binding over the device's `maxStorageBufferBindingSize`, a buffer the GPU cannot allocate, or a pipeline the driver cannot build. It does not resolve with the zeros a failed pass leaves in its output.

### Global arrays and matrices

`uniforms` contains scalar constants in uniform buffers. Despite their historical names, `uniformArrays` and `uniformMatrices` are **global read-only storage buffers**, shared by every feature. Large globals are read in place rather than copied into function-local arrays or passed by value. This avoids the uniform-buffer size limit and large-array compiler stack issues; it is not a promise of faster computation.

Inside `wgslBody`, access an array as `weights[index]`, with `weights_length: u32`. Matrices are flattened row-major: `matrix[row * matrix_cols + col]`, with `matrix_rows` and `matrix_cols` of type `u32`. Empty globals report zero logical length/rows; avoid indexing outside the logical dimensions. Per-feature `attributeArrays` and `attributeMatrices` are for numeric data. Array lengths must be nonnegative integers; zero-length arrays report a logical length of zero. Matrix dimensions must be positive integers, with `rows: 'auto'` additionally allowing zero logical rows for empty/missing matrices. Empty per-feature inputs use nonzero physical storage without changing their logical sizes. Global matrix column counts must also be positive integers. Invalid dimensions reject before GPU work.

### GeoJSON geometry in WGSL

Bind `variableMapping: { road: 'geometry' }` to access each feature's geometry. Autark infers this binding for all GeoJSON geometry types; do not add `road` to `attributeArrays` or `attributeMatrices`. **Migration:** replace a `geometry.coordinates` mapping with `geometry`, remove its array/matrix configuration, and read positions and boundaries as shown below. A `properties.geometry` mapping still reads a property, not the feature geometry.

```ts
const result = await new ComputeGpgpu().run({
  collection,
  variableMapping: { road: 'geometry' },
  resultField: 'length',
  wgslBody: `
    var lengthSum = 0.0;
    for (var n = road.index; n < road.next; n++) {
      let line = road_node(n);
      if line.kind != 3u { continue; } // LineString
      for (var p = line.pointStart; p + 1u < line.pointEnd; p++) {
        lengthSum += distance(road_points[p].xy, road_points[p + 1u].xy);
      }
    }
    return lengthSum;
  `,
});
```

- `road` is the current feature's root `AutkGeometryNode`. `road_node(index)` reads another node in preorder. The subtree spans `[node.index, node.next)`. If the node has children, the first is at `node.index + 1u`, and each child's `next` points to the next sibling or the parent's end.
- A node's `kind` is a `u32`: null `0`, Point `1`, MultiPoint `2`, LineString `3`, MultiLineString `4`, Polygon `5`, MultiPolygon `6`, GeometryCollection `7`, and polygon ring `8`. MultiPoint stores positions directly. MultiLineString has LineString children; MultiPolygon has Polygon children; a Polygon's first ring is its exterior and the rest are holes. GeometryCollection preserves child types and nesting.
- `road_points` is shared across features. Each node's `[pointStart, pointEnd)` range covers its positions and its descendants' positions. Each element is a `vec4f`: X, Y, Z (zero when missing), and coordinate dimension (2 or 3). Positions remain in source order and CRS, with polygon closing positions retained. Empty or null geometries have an empty point range. Iterate inside each line or ring rather than connecting points across child boundaries. The example sums distances in the input coordinate units, not geodesic distances.

```ts
const result = await compute.gpgpuPipeline({
  collection: buildingsGeojson,
  variableMapping: { height: 'properties.height' },
  uniforms: { scale: 2 },
  uniformArrays: { weights: [0.5, 1.5, 2.5] },
  uniformMatrices: { matrix: { data: [[1, 2], [3, 4]], cols: 2 } },
  wgslBody: 'return height * scale + weights[weights_length - 1u] + matrix[matrix_rows * matrix_cols - 1u];',
  resultField: 'weightedHeight',
});
```

Each feature buffer, global array/matrix and output consumes a storage binding. The shared device requests the adapter's `maxStorageBuffersPerShaderStage`; dispatches exceeding the resulting device limit throw before GPU resources are created. Storage binding size and total buffer size limits still apply: a dispatch over them rejects with the GPU's message. Scalars do not consume storage bindings. Global arrays/matrices cannot be modified in WGSL; code that previously modified a local copy must use separate local working data.

For actual GPU regression tests, run `npm run test:webgpu --workspace=@urban-toolkit/autk-compute` from the repository root. This uses local source through Vite and headless Chrome (no CDN/downloaded fixtures); requires Node with built-in WebSocket support and a WebGPU-enabled Chrome. Set `CHROME_BIN` if Chrome is not at the default macOS/Linux path. The test fails if no GPU is available, checks numerical results and validation errors, and prints adapter information. Ordinary Vitest tests check shader generation, binding configuration and GPU error handling against a fake device, not GPU execution.

### API summary

* `new AutkComputeEngine()`: Creates the unified compute engine.
* `gpgpuPipeline(params)`: Runs a WGSL compute pass over feature properties and writes scalar or columnar results into `properties.compute`. Rejects with the GPU's message if the GPU rejects the pass.
* `renderPipeline(params)`: Renders layer views from sampled viewpoints and writes visibility metrics into `properties.compute.render`.
* `ComputeGpgpu`: Lower-level GPGPU pipeline class used by the engine; its `run(params)` resolves and rejects as `gpgpuPipeline` does.
* `ComputeRender`: Lower-level render-analysis pipeline class used by the engine. Render parameters accept an optional `coordinateOrigin: [x, y]` in the input CRS. Reuse one fixed origin when comparing scenes or viewpoint subsets so GPU mesh/camera rounding does not change simply because a subset has different bounds. When omitted, the origin is derived from the viewpoints as before.
* `generateViewOrigins(...)`: Builds camera origins from viewpoint collections.
* `expandCameraSamples(...)`: Expands origins into directional camera samples.
* `buildCameraMatrices(...)`: Builds camera matrices for render sampling.
* `TriangulatorBuildingWithWindows`: Helper for building-window viewpoint generation.

### Pipeline capabilities

* GPGPU inputs can use `variableMapping`, `attributeArrays`, `attributeMatrices`, `uniforms`, `uniformArrays`, and `uniformMatrices`.
* Render aggregation supports `classes` for semantic layer shares and `objects` for per-object visibility.
* Render layers use `id`, `collection`, `type`, and optional `objectIdProperty` values. Object aggregation defaults to `layerId:autkId`. For example, feature 42 in layer `roads` keeps the key `roads:42` after sorting. A non-null property override replaces the ID. Both parts are stringified and URL-encoded separately. Duplicate keys within a layer cause an error.
* GPGPU and render results follow the input order at dispatch. Resolve the returned `autkId` against the current collection if it has since been reordered.
* Each generated building window gets its own `autkId`. Use `properties.sourceAutkId` to find the parent building. `sourceFeatureIndex` and `windowId` refer to the original layout.
* Viewpoints can be derived using strategies such as centroids or building windows, with configurable direction sampling.

### Render geometry and map agreement

Render `tileSize` must be a positive integer multiple of 8; invalid values reject before GPU work. `renderPipeline` and `ComputeRender.run` reject GPU validation, out-of-memory, and internal errors with a `ComputeRender: GPU ... error` message rather than resolving with zero metrics. Per-run buffers and textures are released on success and failure, including partial allocation/upload and readback failures. Error scopes enclose synchronous setup/submission only, so concurrent runs on the shared device do not capture each other's errors.

Render analysis supports `buildings`, `polygons`, `surface`, `water`, `parks`, `roads`, and `polylines`. Buildings use XYZ meshes; the other supported layers use XY meshes padded with zero elevation for analysis. Points, rasters, tiles, and map terrain are not rendered by this pipeline. Layers and viewpoints must already use the same planar CRS; compute does not apply the map's input reprojection or terrain elevation.

Polygon and building meshes use the same core builders as `AutkMap`. With default loading options, building parts without valid height metadata are skipped in both modules. The map-only `loadConfig.buildingsZeroHeight` option can assign random fallback heights; compute does not apply it. For reproducible agreement, supply explicit building height metadata in the collection used by both modules instead of relying on that fallback.

Road widths use the shared OSM `highway` resolver, including its 7-unit full-width fallback. Generic polylines use a 12-unit full width, matching the map default. **Result correction:** render analysis previously used a generic 10-unit width for both roads and polylines; correcting the widths can change visibility metrics without changing request or result shapes.

Both modules use Core centerlines and expansion shaders. Compute expands the geometry once per layer for its own render passes. Map `renderInfo` width overrides, hidden/skipped features, and other interactive render state are not automatically transferred to compute. Cross-module tests compare default widths and polygon/building meshes to guard against drift while the preparation paths remain separate.

## GPU algorithms

`AutkComputeEngine.run` accepts a named algorithm, a nonempty FeatureCollection and ordered numeric attribute paths. Paths are relative to properties unless prefixed with `properties.`. Values must be finite f32 numbers. The engine validates data, creates a per-call GPU workspace and returns `collection`, `metrics` and optional `statistics` and `model`. Row outputs preserve geometry and session IDs. The engine assigns missing IDs through Core. Use distinct `outputColumns` or a single `resultField`.

| Algorithm | Parameters and outputs |
| --- | --- |
| `standardize` | Population z-scores. Constant columns use scale 1. Defaults to a field per path suffixed with `_z`. The model stores means and scales. |
| `descriptive-statistics` | Returns `statistics[path]` containing count, min, max, mean, population variance and standard deviation. Leaves input rows unannotated. |
| `kmeans` | Squared Euclidean distance. Defaults to k = 2, seed = 42, maxIterations = 100 and tolerance = 0.0001 for maximum center movement. Samples initial row indices without replacement, resolves ties to the first center and retains empty centers. Returns zero-based labels and inertia, iterations and convergence metrics. Model centroids are row-major. |
| `linear-regression` | Ordinary least squares with an intercept and required numeric `target` during fitting. Needs more rows than predictors. Uses centered, scaled modified Gram–Schmidt projections and a triangular solve. Rejects degenerate columns at a normalized residual mean square of 1e−10 or below. Returns predictions, training RMSE and R². Constant targets score 1 for zero residual and 0 otherwise. |

```ts
import { AutkComputeEngine, ComputeModel } from '@urban-toolkit/autk-compute';

const engine = new AutkComputeEngine();
const attributes = ['height', 'area'];
const stats = await engine.run({ algorithm: 'descriptive-statistics', collection, attributes });
console.log(stats.statistics?.height);

const trained = await engine.run({
  algorithm: 'linear-regression', collection, attributes,
  target: 'price', resultField: 'estimatedPrice',
});
const snapshot = trained.model!.toJSON();
console.log(snapshot.data.coefficients, snapshot.data.intercept[0], trained.metrics);
const restored = ComputeModel.fromJSON(snapshot);
const predictions = await restored.predict(otherBuildings);
```

`fit` returns just the model of an algorithm that learns parameters. `model.predict(collection)` and `model.transform(collection)` apply the same saved parameters, attribute order and output names. A model stores plain data and the registered algorithm version. Keep preprocessing models alongside downstream models. Random seeds assume a fixed input order. f32 reductions depend on evaluation order. Check tolerances against independent references and inspect conditioning before interpreting a fit.

**Projected coordinates.** Statistics, standardization and regression retain a second component for the residual of each column mean. For example, the mean of 10,000,000 and 10,000,001 is 10,000,000.5 even though a single f32 cannot represent that midpoint. The original inputs must still survive f32 conversion. Subtract a local origin before upload when coordinates differ by less than the f32 spacing at their magnitude. Use the same origin for prediction.

### Writing and composing algorithms

```ts
import { registerAlgorithm, registeredAlgorithm } from '@urban-toolkit/autk-compute';

registerAlgorithm({
  name: 'cluster-standardized',
  async execute(ctx) {
    const scaled = await registeredAlgorithm('standardize')!.execute(ctx);
    const clusters = await registeredAlgorithm('kmeans')!.execute({
      ...ctx, input: scaled.output!,
    });
    // This extension returns labels only. A reusable model must retain both fitted stages.
    return { output: clusters.output, metrics: clusters.metrics };
  },
});
```

Use `checkAlgorithm` to check a definition before registration. The registry rejects duplicate names. Built-in definitions are frozen and reserved. Inspect definitions with `registeredAlgorithm`, check availability with `hasRegisteredAlgorithm` and remove custom definitions with `unregisterAlgorithm`. Register only trusted JavaScript and WGSL. Definitions may specify named `inputs`, a version, default column names, a target requirement and model validation. Use a binding object such as `attributes: { value: 'height' }` for named inputs. Implement `execute` with `ctx.fitted` for inference. A custom model stores arrays of finite numbers.

`ctx.gpu` is a `GpuWorkspace`. Its row-major `GpuMatrix` handles belong to that invocation. Use `upload`, `map`, `reduce`, `transpose`, `multiply`, `dispatch` and `pass` to compose device-side work. For example, to square every value:

```ts
const output = await ctx.gpu.map({
  inputs: [ctx.input], rows: ctx.input.rows, cols: ctx.input.cols,
  body: 'return x0[i] * x0[i];',
});
```

The body sees `i`, `row`, `col` and storage arrays `x0`, `x1`, etc. Use `kind: 'u32'` for integer labels. `reduce` combines rows per column and optionally accepts `{ labels, count, fallback }` for dynamic groups. Use zero-based labels below count. `dispatch` takes an entire WGSL shader with inputs followed by a single allocated output. `pass` uses existing bindings in group zero and supports named entry points. Explicitly `read` only the results needed on the host. Use `release` for loop temporaries. Remaining buffers are destroyed when the callback ends, including on failure. `GpuWorkspace.run` also supports direct use without the algorithm registry.

Registered definitions can consume outputs of render analysis. For example, pass the collection returned by class aggregation to `engine.run` with `attributes: ['compute.render.classes.sky']`. That boundary currently materializes a FeatureCollection on the host. Composing numeric kernels inside one workspace keeps their intermediate matrices on the GPU.

## GPGPU scopes

Omitting `scope` keeps existing per-row WGSL signatures. Both `ComputeGpgpu.run` and `engine.gpgpuPipeline` support the following additions.

```ts
const totals = await engine.gpgpuPipeline({
  collection, scope: { type: 'group', groupBy: 'district' },
  variableMapping: { h: 'height', a: 'area' },
  wgslBody: 'return h * a;', reduction: 'sum', resultField: 'totalVolume',
});
```

- `group` uses a direct property key with string or finite numeric values in first-seen order. `collection` forms one group for nonempty input. Both return new null-geometry features with fresh IDs and `properties.sourceAutkIds`. Empty input returns no rows.
- With a reduction, WGSL runs once per member. Choose sum, mean, min, max, count, any or all. Count counts rows. Any and all treat nonzero as true. Large groups use tiled partial reductions. Without a reduction, WGSL runs once per group with `groupSize` and member accessors such as `hAt(i)`.
- `{ type: 'feature-set', set: { collection: trees, variableMapping: { h: 'height' }, members } }` keeps one result per primary feature. Supply a Map of primary session IDs to ordered arrays of unique secondary session IDs. Every primary needs an entry, including explicit empty lists. Omit the map to share the entire secondary collection. Use `setSize` and `hAt(i)` in the shader. Guard empty sets.
- Member array and matrix accessors use flattened row-major `nameAt(i, k)` and `nameLength(i)`. A geometry accessor returns the root node for that member. Group construction resolves session IDs on the CPU. Dynamic algorithm memberships use GPU label buffers.

## Directional measurements

Set `aggregation: { type: 'objects', coverage: 'tile-pixels' }` on a perspective render call to add `coverage.visiblePixels`, `coverage.totalPixels` and `coverage.fraction` to visible objects. The denominator includes background. Existing `sampleRatio` counts samples with hits. Overlapping perspectives count separately.

```ts
import { ComputeRender } from '@urban-toolkit/autk-compute';

const scene = await new ComputeRender().prepare({
  layers: [{ id: 'context', type: 'buildings', collection: buildings }],
  receivers: receiverPoints, coordinateOrigin: origin,
});
try {
  const result = await scene.run({
    sampling: { type: 'directions', directions: [[0, 0, 1], [1, 0, 1]] },
    resolution: 1024, biasMeters: 0.05,
  });
  console.log(result.count, result.longestRun);
} finally {
  await scene.dispose();
}
```

Supply building layers or `mesh: { positions, indices? }` with local f32 XYZ positions and optional u32 triangle indices. Receivers are XYZ Point features or packed local triples. Use a common projected meter frame and an origin near the data before f32 conversion. Packed inputs are already local. Optional packed normals include back-facing samples as blocked. Directions point from receiver toward source. The result follows receiver order. A single direction also returns `blocked`, a byte mask. Counts, prefix, suffix and longest run span all batches in call order. Use separate runs for discontinuities.

`sampling: { type: 'directional-interval', start, end, samples }` interpolates projected positions on the first direction's plane at equal angular steps, including both ends. One sample uses the start. Split intervals spanning 90° or more. This assumes a suitable directional path. Explicit directions use independent orthographic fits. The depth volume uses 24-bit quantization, a 256 MiB limit and at most 32 slices per batch by default. Device limits also apply. Raster resolution, normals and bias affect results. Validate against rays for the scene of interest. Calls are serialized, an AbortSignal can stop further submissions and the scene must be prepared again after device loss.

## Raycasting

Use `ComputeRaycast` to find intersections along a line of sight. Use `ComputeRender` for rasterized visibility and directional masks. Both accept a prepared scene, serialize calls and expose `dispose()`. The application decides when to replace a scene after a geometry change. Always release it after the last query.

```ts
import { ComputeRaycast } from '@urban-toolkit/autk-compute';

const scene = await new ComputeRaycast().prepare({
  layers: [{ id: 'buildings', collection: buildings, type: 'buildings' }],
  coordinateOrigin: [450000, 4636000],
});
try {
  const result = await scene.run({
    origins: observerPoints,
    sampling: { type: 'target', target: [450090, 4636008, 14] },
    query: { type: 'all', maxHits: 8, distinctBy: 'feature' },
  });
  if (result.truncated.some(Boolean)) throw new Error('Increase the hit limit or split the scene.');
  console.log(result.collection, result.hit(0), result.hit(0, 1));
} finally {
  await scene.dispose();
}
```

### Geometry and measurements

- Use one projected, metric frame. Set `coordinateOrigin` near the site to preserve f32 precision. Building layers use Core's building triangulator, including part heights and optional `buildingHeightScale`. Polygon, surface, park and water layers are planar at z = 0. Layer IDs must be unique. Supply an explicit mesh for other surfaces.
- Alternatively use `mesh: { positions, indices?, featureIndices?, partIndices? }`. Positions are local f32 XYZ triples. Indices are u32 vertex references. Feature and part indices are u32 values per triangle. A mesh without feature indices treats each triangle as a separate feature.
- Origins are XYZ Point features in scene coordinates or local Float32Array triples. Targets and returned positions use scene coordinates. Directions are normalized vectors pointing away from the origin. The CPU builds a bounding volume hierarchy once and WebGPU traverses it in parallel across rays. The intersection test is double-sided. Normals follow triangle winding.
- `sampling` accepts `{ type: 'direction', direction }`, `{ type: 'directions', directions }` or `{ type: 'target', target }`. A target limits the ray to its distance. The default distance interval excludes the first 0.000001 units and includes the upper bound. Use `minDistance` and `maxDistance` to narrow it.
- `any` accepts the first hit encountered during traversal. `closest` selects the minimum distance. `all` sorts by distance with a required `maxHits` of 1–4096. By default each intersected triangle counts. With `distinctBy: 'feature'` only the nearest hit for each feature counts. Equal distances prefer the lower scene feature index and then the lower original triangle index.
- Results have one row per origin and direction in origin-major order. Check `counts[row]`, `truncated[row]` and `hit(row, rank)`. Rank starts at zero. An absent hit yields `undefined`. For layer inputs, each hit reports its layer ID, session autkId, layer-local feature index, original building geometry index as `partIndex`, and scene triangle index. A packed mesh uses the supplied numeric feature and part indices.
- `blockedCounts` counts obstructed directions per origin. Point inputs also return `collection` with observer IDs preserved and `properties.compute.raycast` attached. One direction reports the first hit, count and truncation. Several directions report `blockedCount` and `sampleCount`. The hit's nested autkId identifies the blocker.
- The output needs `4 × origins × directions × (2 + 4 × maxHits)` bytes, with one slot for any or closest. Split large queries along origins or directions to fit the device storage limit. Geometry and the index must each fit a storage binding. Recreate the scene after device loss.

### Custom processing and GPU composition

Pass a trusted `wgslBody` to return an f32 for each retained hit or miss. For example, `if (!hit.found) { return 0.0; } return exp(-0.05 * hit.distance);`. The body sees `originIndex`, `directionIndex`, `direction` and `hit` with found, distance, local position, normal, scene-wide feature index, part index and original triangle index. Read the first value in `values[row]` or use `hit(row, rank)?.value`.

In a `GpuWorkspace.run` callback, call `scene.runGpu(gpu, options)` to retain the result for subsequent kernels. The workspace owns this matrix. A ray row contains u32 count and truncation followed by four words per hit (scene feature index, internal triangle slot, distance bits and custom value bits). Read the last two using `bitcast<f32>`. Prefer `scene.scatter(gpu, options, {inputs, outputs, body})` for per-hit processing. Its body sees `originIndex`, `directionIndex`, `hitCount`, `rank`, `truncated`, `featureIndex`, `hitDistance` and `hitValue`. It runs only for retained hits.

`gpu.zeros(rows, cols, kind)` allocates cleared storage. `gpu.scatter({inputs, outputs, rows, body})` runs a body for each row, with read-only arrays `x0`, `x1` and atomic u32 destinations `out0`, `out1` in argument order. For example, accumulate counts with `atomicAdd(&out0[featureIndex], 1u);` inside a ray scatter. Use dense indices and size outputs to cover every possible destination.

### Ordered occlusion

- Request `output: 'masks'` in a directional render query to get one byte mask per sample. The default returns summaries and the single-direction mask.
- A prepared render scene's `runGpu(gpu, options)` returns one u32 row per receiver with count, prefix, longest run and suffix. In mask mode the remaining words hold 32 observations each, earliest first in the least significant bit.
- `ComputeGpgpu.reduceRuns(masks, order, signal?)` accepts equal-length byte masks and an ordered list of mask indices. Repeated indices reuse the same observation. Insert `-1` to break a continuous run. The result contains per-receiver `count` and `longestRun`.
- `gpu.orderedRuns(bits, order)` performs the equivalent scan on a packed u32 bit matrix with a one-column u32 order matrix. Use 0xffffffff as a break. Its output columns are count, prefix, longest and suffix.
