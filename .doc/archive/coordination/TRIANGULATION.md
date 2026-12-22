# Map and compute triangulation

[Coordination index](README.md)

## Geometry roadmap

**Core owns one geometry implementation per layer family.** Every present and future renderer must use it for every layer it supports. Given the same source geometry, origin and resolved geometry parameters, Map display, Map picking and ComputeRender must agree on topology, expanded positions and feature ownership. Cameras, shading and aggregation can differ. A renderer may reject an unsupported layer. It must never substitute a different triangulator.

Core supplies the CPU builders, buffer layouts and any WGSL functions that determine geometry. Consumers compose those functions into their pipelines and manage device resources. The contract permits indexed meshes, centerlines and instances. It does not require a shared GPU device or a single buffer format for all layers. DB, Plot and ComputeGpgpu retain their data-oriented paths.

### Where the work runs

| Layer or operation | Core CPU work | Shared GPU work |
| --- | --- | --- |
| Roads and polylines | Clean paths, determine adjacency, junctions and triangle connectivity | Expand widths, joins and caps for display, picking and visibility |
| Polygons, surface, parks and water | Normalize rings and triangulate fills with Earcut, including holes and multipolygons | Apply transforms and any requested elevation |
| Buildings | Resolve parts and heights, construct footprints, walls, floors and roofs, including irregular roof topology | Scale model elevations and transform normals. Map adds terrain displacement afterward |
| Points | Prepare feature instances | Expand point symbols and apply size |
| Raster and terrain | Prepare grid connectivity and height data | Sample heights and displace vertices |
| Tiles and background | Identify the underlying geometry family when applicable and reuse its builder | Reuse the matching expansion for geometry-bearing content |

Keep complex triangulation on the CPU. Reuse topology across frames and parameter changes when connectivity is unchanged. If a parameter changes connectivity, rebuild the affected topology through Core. For example, a change in road width ratios can alter which branches form a junction. A uniform width override must be tested against the same effective widths in both consumers.

## Group A implementation

- **Lines and roads.** [PolylineBuilder](../../../autk-core/src/polyline-builder.ts) emits the same topology, source ranges, widths and adjacency for both renderers. Core exports [polylineExpansionWGSL](../../../autk-core/src/shaders/polyline-expansion.wgsl). Map runs it in the display and picking vertex shaders. ComputeRender runs it [once per layer](../../../autk-compute/src/pipelines/render/shaders/render-lines.wgsl) before sampling viewpoints. Each invocation expands one five-vertex node. ComputeRender binds aligned slices for large layers and reuses the resulting XYZ buffer across views. Both consumers accept a positive full-width override named `polylinesWidth`. Ordinary lines default to 12 workspace units. The standalone `TriangulatorPolylines.buildMesh` CPU utility remains available for callers that need buffered polygons. Its default half-width changed from 5 to 6. Neither renderer uses it.
- **Buildings.** Map and ComputeRender use [TriangulatorBuildings.buildPackedMesh](../../../autk-core/src/triangulator-buildings.ts). Its `geometry` contains contiguous XYZ coordinates and rebased indices. Each entry in `components` supplies the source index and counts for that feature. Prefix sums give the start of its vertices and triangles. Empty parts cannot shift the following feature's identity. The [writer](../../../autk-core/src/building-mesh-writer.ts) appends flat walls, roofs and optional floors directly, with reusable ring scratch space. Complex roof parts use the existing CPU builder. The public chunk API uses the same writer. Compare like-for-like [height policies](BUILDING-HEIGHTS.md), including explicit estimates for missing heights.
- **Polygons, parks, water and surface.** Both consumers use Core's polygon triangulator. Map also uses Core to build borders and [terrain-conforming surface meshes](../../../autk-core/src/terrain-surface.ts). Map terrain is an additional display option. ComputeRender has no terrain input.
- **Map-only inputs.** Core provides point centers, the unit quad and expansion function, and raster mesh construction. Tiles and background are Map display resources. No new scene types were added to ComputeRender.
- **Buffer ownership.** Map's display pipelines own geometry buffers. Picking borrows the same positions and indices, including line adjacency and point instances. Pass-specific feature state remains independent. Direct uploads honor typed-array offsets and lengths. ComputeRender shares layer buffers across object draws and retains separate object IDs and draw ranges.

[Mesh comparisons](../../../autk-compute/test/pipelines/render/render-layer-parity.test.ts) cover holes, multipart lines, collapsed paths and reordered owners. [DB round trips](../../../autk-db/test/vector-loading.test.ts) check source indices after filtering. The [Map browser suite](../../../autk-map/test/render-order.webgpu.ts) and [Compute browser suite](../../../autk-compute/test/pipelines/render/render-webgpu-cases.ts) exercise the [same fork locations](../../../autk-core/test/road-forks.ts). The [sizing fixture](../../../autk-map/test/render-sizing.webgpu.html) checks numerical expansion to 0.001 workspace units. Keep parity fixtures current whenever a renderer adds a layer type.

### Dynamic heights and packed planar geometry

Set `map.updateRenderInfo('buildings', { buildingHeightScale: 1.5 })` to multiply the layer's model Z coordinates by 1.5. Pass the same `buildingHeightScale` on the corresponding ComputeRender layer for matching visibility. The default is 1. The scale must be positive and finite in float32.

The [shared vertex transform](../../../autk-core/src/shaders/building-expansion.wgsl) scales bases, walls and roofs about model Z = 0. Map adjusts normals for sloped surfaces, invalidates picking and updates one float in each pass without rebuilding the mesh. The terrain offset stays in world units. Source heights, sampling viewpoints and analytical data stay unchanged. Individual building edits still require updating geometry.

Map and ComputeRender request packed fills and centerlines from Core. Map requests packed borders as well. The [planar writer](../../../autk-core/src/planar-mesh-writer.ts) rebases each path's indices as it appends vertices. In packed mode use component counts and source indices for ownership. A single buffer can cover many source features. Public builders still default to separate chunks. [Regression tests](../../../autk-core/test/packed-planar.test.ts) compare positions and indices against a merge of those chunks.

### Measured performance

Local measurements used Node 26.13.0 and Chrome 159 on an Apple GPU. The baseline was the working tree immediately before the packed mesh changes. The bundled Niterói extract returned 13 buildings in the test bounds. The large case below uses a synthetic grid of 160,000 rectangles with varying heights. It cannot establish the performance of the full Niterói collection.

| Measurement | Previous median / p95 | Updated median / p95 |
| --- | ---: | ---: |
| Core mesh and merge, synthetic grid | 234.0 / 237.1 ms | 77.2 / 78.6 ms |
| Core mesh and merge, Lower Manhattan, 358 source rows | 14.4 / 16.3 ms | 13.2 / 14.2 ms |
| Map through first completed frame, synthetic grid | 528.9 / 546.6 ms | 249.0 / 275.8 ms |

The [Core benchmark](../../../autk-core/test/benchmark-buildings.mjs) compared positions and indices byte for byte and verified component metadata. It alternated paths for three warm-ups and 20 measured runs. The first-frame comparison used two warm-ups and seven measured runs per version with an initialized map and a ready collection. It included fitting, drawing and waiting for queue completion. For seven runs the nearest-rank p95 is the slowest sample. Buffer writes fell from 243.2 MB to 185.6 MB. The median Chrome heap increase sampled at frame completion fell from about 528 MiB to 194 MiB. A separate run sampled Chrome's precise JS heap at queue writes, load completion and frame completion after garbage collection before each load. The median of the highest sampled increases fell from 528 MiB to 209 MiB. Allocations between samples and GPU memory are outside that measurement.

An isolated comparison of 640,000 wall quads produced matching pixels. Instancing reduced the test's geometry buffers from 76.8 MB to 17.9 MB but raised median draw time from 1.4 ms to 2.5 ms over 21 measured draws. Retain indexed walls.

On the same number of wall quads, an isolated height update and completed draw took 6.1 ms median and 9.0 ms p95 with CPU position updates. A shader scale took 1.1 ms median and 1.5 ms p95. Both produced matching pixels and a median static draw of 1.0 ms after six warm-ups and 21 measured draws. The prototype wrote 4 bytes per change against 30.72 MB of positions. Map writes 4 bytes for each of its two passes.

The [planar benchmark](../../../autk-core/test/benchmark-planar.mjs) compared the previous Core build plus merging with packed construction. Positions, indices, components, widths and adjacency matched. These are medians of nine measured runs after three warm-ups. Polygon times include borders. The Berlin case shows that packing offers little benefit when triangulating a few complex polygons dominates the work.

| Input | Previous plus merge | Packed |
| --- | ---: | ---: |
| 10,000 rectangles | 10.76 ms | 6.55 ms |
| 10,000 three-node polylines | 10.16 ms | 5.51 ms |
| 10,000 three-node roads | 29.91 ms | 24.65 ms |
| 97 Berlin districts | 17.41 ms | 18.13 ms |
| 725 gallery paths as polylines | 1.88 ms | 1.55 ms |
| 725 gallery paths as roads | 4.81 ms | 4.68 ms |

Run these checks after a workspace build. The Core benchmark defaults to the current compatibility API plus merging. Pass a previous built Core module as the second argument for a historical comparison. Replace the first argument with a projected GeoJSON file to measure another dataset.

```sh
node --expose-gc autk-core/test/benchmark-buildings.mjs -
# Optional positional arguments are a prior Core bundle, polygon GeoJSON and line GeoJSON.
node --expose-gc autk-core/test/benchmark-planar.mjs -
node autk-compute/test/run-webgpu.mjs /autk-map/test/building-load.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-map/test/render-order.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-map/test/terrain-surface.webgpu.ts
node autk-compute/test/run-webgpu.mjs
```

### Shared road junctions

Map and ComputeRender use [the same junction index](../../../autk-core/src/line-paths.ts) for open paths in one `roads` layer. Matching uses source XY and elevation (zero when omitted) before local float32 rounding. Through streets split at shared interior vertices. Each part keeps the original feature's color, selection, visibility and ID.

At a crossing, adjacent road edges meet at the intersection of their offset lines. Each branch owns a triangle from those corners to the common center. This keeps the color boundary and picking independent of draw order at ordinary intersections. Core stores trim factors for default road widths and uniform width overrides. Both renderers consume these factors on the GPU.

When offset edges intersect behind one road, the other edge stops at its flat cap. At a shallow fork, a narrower branch can lie inside two wider neighbors. In that case the wider roads join directly and the narrow branch retains its flat end. This permits local overlap while keeping the outside of the bend covered.

To avoid inverted quads, trimming stops halfway along each adjacent segment. Very short segments, nearly parallel branches (less than about 29 degrees apart), and offset intersections behind a branch can still overlap. Where the angle exceeds 180 degrees, each bordering branch fills half of the exposed sector with a bounded bevel at its own half-width.

Dead ends, closed paths and generic polylines retain their original behavior. There is no snapping, matching across layers or automatic junction at a crossing without a common source vertex.

## Original investigation

**Goal.** Given the same source features, layer semantics and coordinate system, the direct map, DB-to-map and compute paths should agree on which geometry participates and which source feature owns it. Compare effective widths, heights and spatial extent. Different renderers can use different vertex layouts.

## What agreed at the time of the investigation

Before this change, Map and ComputeRender already shared polygon fills, default building meshes and a road width resolver. Map expanded centerlines in a vertex shader while ComputeRender buffered them on the CPU. The two packages also maintained separate plain-line width defaults. The [current implementation](#group-a-implementation) replaces both sources of divergence.

## Reproduced differences

Local checks at `039baff1` used Node 26.13.1 and a common origin of `[0, 0]`. The checks compared the map loader and compute mesh preparation before GPU upload. Rendered pixels and picking still need browser tests.

| Input | Observed behavior | Consequence |
| --- | --- | --- |
| A line inside two nested geometry collections | [Map's line builder](../../../autk-core/src/polyline-builder.ts#L85) emitted geometry for feature 0. [Compute's line builder](../../../autk-core/src/triangulator-polylines.ts#L178) warned and emitted none for the same explicit family. | A road shown on the map can be absent from a visibility calculation. |
| Nested point or polygon | Map inferred the correct family recursively, then the [point](../../../autk-core/src/triangulator-points.ts#L89) or [polygon](../../../autk-core/src/triangulator-polygons.ts#L342) builder skipped the nested child. The layer failed with an empty mesh. | Inference accepts geometry that construction cannot consume. |

## Original regression criteria

1. **Share geometry traversal and defaults.** Reuse a core iterator over supported leaves with their original feature and part indices. Apply it to point instances, polygon fills and borders, and both line paths. Keep [building part indices](../../../autk-core/src/building-feature.ts#L18) explicit and reject unsupported nesting consistently. Define the default line width once. Use the [building height resolver](BUILDING-HEIGHTS.md) for meshes and window sampling, with an explicit policy for missing heights.
2. **Extend the existing tests.** For each fixture above, compare direct map loading, DB export with its reported type, and compute for supported render types. Assert nonempty expected geometry, source offsets, effective dimensions and diagnostics. Include multipart features, holes, collapsed paths and reordered rows. Test the GPU path separately. [Plot](../../../autk-plot/src/plot-base-data.ts#L133) and [per-row compute](../../../autk-compute/src/workspace/stdlib/data/geometry-encoding.ts) should preserve source rows even when a feature has no renderable geometry. Keep their data paths independent of triangulation.

Use [matching input coordinates](VECTOR-LOADING.md) and a common origin. Compare the set of source features with nonempty geometry, including multiple chunks from one feature. Verify [map picking](MAP-PICKING.md) and [compute aggregation](COMPUTE-AGGREGATION.md) against that set.
