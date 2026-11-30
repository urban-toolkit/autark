<div align="center">
  <img src="../logo.png" alt="Autark Logo" height="150"/></br>

  <h1>@urban-toolkit/autk-compute</h1>

  <br>
  <p><strong>WebGPU computation engine for analytical and render-based pipelines.</strong></p>

  <p>
    <a href="https://arxiv.org/abs/2604.20759">Paper</a> ·
    <a href="https://autarkjs.org/">Website</a>
  </p>  
</div>
<br>

## Autark toolkit

**Autark** is a serverless, modular TypeScript toolkit for prototyping urban visual analytics systems entirely in the browser. It supports client-side workflows for loading, storing, querying, joining, computing, and visualizing physical and thematic urban data using standard formats such as OpenStreetMap, GeoJSON, GeoTIFF, and CSV.

The toolkit is available as the umbrella package `@urban-toolkit/autk` or as individual modules:

* `@urban-toolkit/autk-db`: In-browser spatial database for urban datasets.
* `@urban-toolkit/autk-compute`: WebGPU computation engine for analytical and render-based pipelines.
* `@urban-toolkit/autk-map`: WebGPU-based 2D/3D vector map visualization library.
* `@urban-toolkit/autk-plot`: D3.js-based plotting library for linked urban data views.

ESM, CommonJS, and classic browser-script builds are supported. See [package formats and loading instructions](https://github.com/urban-toolkit/autark/blob/main/.doc/PACKAGE-FORMATS.md). For browser scripts, load `autk-core.umd.cjs` before `autk-compute.umd.cjs`; the globals are `autkCore` and `autkCompute`. Actual GPU execution still requires WebGPU.

## @urban-toolkit/autk-compute

`@urban-toolkit/autk-compute` provides WebGPU pipelines for running analysis over GeoJSON feature collections. It includes a GPGPU pipeline for custom WGSL expressions over feature attributes and a render pipeline for visibility-style metrics from sampled viewpoints. Results are written back to `feature.properties.compute` on the returned collection.

### Basic usage

```ts
import { AutkComputeEngine } from '@urban-toolkit/autk-compute';

const compute = new AutkComputeEngine();

const result = await compute.gpgpuPipeline({
  collection: buildingsGeojson,
  variableMapping: {
    height: 'properties.height',
    footprint: 'properties.area',
  },
  wgslBody: 'return height * footprint;',
  resultField: 'volumeProxy',
});

console.log(result.features[0].properties?.compute?.volumeProxy);
```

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
* Render layers use `id`, `collection`, `type`, and optional `objectIdProperty` values.
* Viewpoints can be derived using strategies such as centroids or building windows, with configurable direction sampling.

### Render geometry and map agreement

Render `tileSize` must be a positive integer multiple of 8; invalid values reject before GPU work. `renderPipeline` and `ComputeRender.run` reject GPU validation, out-of-memory, and internal errors with a `ComputeRender: GPU ... error` message rather than resolving with zero metrics. Per-run buffers and textures are released on success and failure, including partial allocation/upload and readback failures. Error scopes enclose synchronous setup/submission only, so concurrent runs on the shared device do not capture each other's errors.

Render analysis supports `buildings`, `polygons`, `surface`, `water`, `parks`, `roads`, and `polylines`. Buildings use XYZ meshes; the other supported layers use XY meshes padded with zero elevation for analysis. Points, rasters, tiles, and map terrain are not rendered by this pipeline. Layers and viewpoints must already use the same planar CRS; compute does not apply the map's input reprojection or terrain elevation.

Polygon and building meshes use the same core builders as `AutkMap`. With default loading options, building parts without valid height metadata are skipped in both modules. The map-only `loadConfig.buildingsZeroHeight` option can assign random fallback heights; compute does not apply it. For reproducible agreement, supply explicit building height metadata in the collection used by both modules instead of relying on that fallback.

Road widths use the shared OSM `highway` resolver, including its 7-unit full-width fallback. Generic polylines use a 12-unit full width, matching the map default. **Result correction:** render analysis previously used a generic 10-unit width for both roads and polylines; correcting the widths can change visibility metrics without changing request or result shapes.

This is default-geometry agreement, not a shared rendering pipeline: map lines use shader-expanded centerlines, while compute lines use buffered triangles, so joins and caps can differ. Map `renderInfo` width overrides, hidden/skipped features, and other interactive render state are not automatically transferred to compute. Cross-module tests compare default widths and polygon/building meshes to guard against drift while the preparation paths remain separate.

## Resources

- [Documentation](https://autarkjs.org/introduction.html)
- [Examples](https://autarkjs.org/gallery/)
- [Use Cases](https://autarkjs.org/usecases/)
