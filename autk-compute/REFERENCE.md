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
* `ComputeRender.prepare({ mesh, receivers, normals })`: Prepares triangles and points for pictures from given directions, as from the sun (see below).
* `ComputeGpgpu.reduceRuns(masks, order)`: Counts, for each point, the steps of a sequence in which its mask is set, and the longest run of them.
* `ComputeRaycast.prepare({ mesh })`: Prepares triangles for exact rays, which name the owner of what they meet.
* `GpuWorkspace.run(async gpu => ...)`: Keeps matrices on the GPU between passes.
* `generateViewOrigins(...)`: Builds camera origins from viewpoint collections.
* `expandCameraSamples(...)`: Expands origins into directional camera samples.
* `buildCameraMatrices(...)`: Builds camera matrices for render sampling.
* `TriangulatorBuildingWithWindows`: Helper for building-window viewpoint generation.

### Pipeline capabilities

* GPGPU inputs can use `variableMapping`, `attributeArrays`, `attributeMatrices`, `uniforms`, `uniformArrays`, and `uniformMatrices`.
* Render aggregation supports `classes` for semantic layer shares and `objects` for per-object visibility. With `coverage: 'tile-pixels'`, each visible object also gets `coverage: { visiblePixels, totalPixels, fraction }`, over all samples of the viewpoint.
* Render layers use `id`, `collection`, `type`, and optional `objectIdProperty` values. An optional `countAs` names the class that a layer's pixels count under in `classes` aggregation, in place of its `type`. Layers of one class add up.
* Viewpoints can be derived using strategies such as centroids or building windows, with configurable direction sampling, or their camera samples can be given.

### Camera samples of your own

`viewpoints.samples` takes the place of `strategy` and `sampling` when each feature looks its own way:

```ts
const result = await compute.renderPipeline({
  layers: [
    { id: 'buildings', type: 'buildings', collection: buildings },
    { id: 'crowns', type: 'buildings', countAs: 'tree', collection: crowns },
  ],
  viewpoints: {
    collection: windows,
    samples: windows.features.map(({ geometry, properties }, collectionIndex) => {
      const [x, y, z] = geometry.coordinates;
      const [dx, dy, dz] = properties.normal;
      return { collectionIndex, eye: [x, y, z], lookAt: [x + dx, y + dy, z + dz] };
    }),
  },
  aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
});
```

`collectionIndex` is the feature that a sample counts for. A feature can have any number of samples, or none, which gives a `sampleCount` of 0. Samples beside `strategy` or `sampling`, a `collectionIndex` outside the collection, and an `eye` and `lookAt` that are not two separate points of three finite numbers reject before GPU work. Without a `coordinateOrigin`, a collection that has no geometry takes the place of its first sample as the origin.

### Batches and submissions

The samples of a batch are drawn into tiles of one texture. Every sample draws the whole scene, so a batch is submitted in parts of up to 100 million triangles and 50 million draws, and at least one sample. Each part waits for the one before, which leaves the page and other GPU work a turn. The parts do not change a result, because every sample keeps its tile.

The tile that a sample falls on can change its counts by a pixel. To compare two scenes to the pixel, give both the same samples in the same order, and the same `coordinateOrigin` and `tileSize`. In `objects` aggregation, a batch also gets smaller with the number of objects on a device with a small storage limit. Two scenes with different numbers of objects are sure to share their tiles only in requests of one batch: at most 16,384 samples of 64 pixels, and at most 33 million samples times objects.

### Pictures from given directions

`ComputeRender.prepare` tells which points have something in front of them, seen from far away in given directions, such as from the sun. A direction leads from the points toward the source. For each one the triangles are drawn into a picture of `resolution` texels a side (512 unless set), which is fitted to all the points and keeps what is nearest the source. A point is blocked when the picture holds something more than `biasMeters` (0.05 unless set) nearer than it. With `normals`, a point that faces away from the source is blocked too.

```ts
const scene = await new ComputeRender().prepare({
  mesh: { positions }, // XYZ triangles in local meters, z up, with optional `indices`
  receivers, // XYZ points, at most 4,194,240
  normals, // optional, one for each point
});
try {
  const { masks } = await scene.run({
    sampling: { type: 'directions', directions }, resolution: 4096, biasMeters: 1, output: 'masks',
  });
  // The steps of two days, by the numbers of their directions. -1 ends a run, as a night does.
  const { count, longestRun } = await new ComputeGpgpu().reduceRuns(masks!, [0, 1, 2, -1, 0, 3, 2]);
} finally {
  await scene.dispose();
}
```

`run` gives for each point the `count` of directions in which it is blocked, the `longestRun` of them in a row, and the runs at the start and at the end (`prefix`, `suffix`). `output: 'masks'` adds the answers themselves, a byte for each point in each direction.

The answers can stay on the GPU. Inside `GpuWorkspace.run`, `scene.runGpu(gpu, options)` gives a matrix with a row for each point: count, prefix, longest and suffix, then with `output: 'masks'` a bit for each direction, 32 to a column and the lowest first. `gpu.scatter({ inputs, outputs, rows, body })` runs WGSL for each `row`, with the inputs as the arrays `x0`, `x1`, ... and the outputs as the atomic `u32` arrays `out0`, `out1`, .... `gpu.read(matrix)` brings a result back. A workspace releases its matrices when its callback ends.

`ComputeRaycast.prepare` finds what stands on a ray by exact intersection, and whose it is:

```ts
const rays = await new ComputeRaycast().prepare({ mesh: { positions, ownerIndices } }); // a number of yours for each triangle
try {
  const hits = await rays.run({
    origins, sampling: { type: 'directions', directions }, query: { type: 'all', maxHits: 8, distinctBy: 'feature' },
  });
  const row = point * directions.length + direction;
  for (let rank = 0; rank < hits.counts[row]; rank++) console.log(hits.hit(row, rank)!.ownerIndex);
} finally {
  await rays.dispose();
}
```

`closest` keeps the nearest hit, and `any` the first one found. With `all`, `truncated[row]` says that a ray met more than `maxHits`: ask again with a higher limit.

These calls have the names, the shaders and the answers of the ones on Autark's main, for triangles and numbered points alone. Main's layers, Point features, projective pictures and custom ray kernels are not in this version.

### Render geometry and map agreement

Render `tileSize` must be a positive integer multiple of 8; invalid values reject before GPU work. `renderPipeline` and `ComputeRender.run` reject GPU validation, out-of-memory, and internal errors with a `ComputeRender: GPU ... error` message rather than resolving with zero metrics. Per-run buffers and textures are released on success and failure, including partial allocation/upload and readback failures. Error scopes enclose synchronous setup/submission only, so concurrent runs on the shared device do not capture each other's errors.

Render analysis supports `buildings`, `polygons`, `surface`, `water`, `parks`, `roads`, and `polylines`. Buildings use XYZ meshes; the other supported layers use XY meshes padded with zero elevation for analysis. Points, rasters, tiles, and map terrain are not rendered by this pipeline. Layers and viewpoints must already use the same planar CRS; compute does not apply the map's input reprojection or terrain elevation.

Polygon and building meshes use the same core builders as `AutkMap`. With default loading options, building parts without valid height metadata are skipped in both modules. The map-only `loadConfig.buildingsZeroHeight` option can assign random fallback heights; compute does not apply it. For reproducible agreement, supply explicit building height metadata in the collection used by both modules instead of relying on that fallback.

Road widths use the shared OSM `highway` resolver, including its 7-unit full-width fallback. Generic polylines use a 12-unit full width, matching the map default. **Result correction:** render analysis previously used a generic 10-unit width for both roads and polylines; correcting the widths can change visibility metrics without changing request or result shapes.

This is default-geometry agreement, not a shared rendering pipeline: map lines use shader-expanded centerlines, while compute lines use buffered triangles, so joins and caps can differ. Map `renderInfo` width overrides, hidden/skipped features, and other interactive render state are not automatically transferred to compute. Cross-module tests compare default widths and polygon/building meshes to guard against drift while the preparation paths remain separate.
