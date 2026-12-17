# Map and compute triangulation

[Coordination index](../02-COORDINATION.md)

**Goal.** Given the same source features, layer semantics and coordinate system, the direct map, DB-to-map and compute paths should agree on which geometry participates and which source feature owns it. Compare effective widths, heights and spatial extent. Different renderers can use different vertex layouts.

## What already agrees

Map and compute render use the same core polygon fills and default building meshes. The [existing parity tests](../../../autk-compute/test/render-layer-parity.test.ts) compare these at a common origin. They also check road widths and the default full line width of 12 workspace units. [Map](../../../autk-map/src/map.ts#L2386) expands centerlines in a shader. [Compute](../../../autk-compute/src/compute-render.ts#L450) buffers lines into triangles on the CPU. Both use the same road width resolver. The plain line width is defined twice as [12 full](../../../autk-map/src/types-layers.ts#L28) and [6 half](../../../autk-compute/src/compute-render.ts#L59).

## Reproduced differences

Local checks at `039baff1` used Node 26.13.1 and a common origin of `[0, 0]`. The checks compared the map loader and compute mesh preparation before GPU upload. Rendered pixels and picking still need browser tests.

| Input | Observed behavior | Consequence |
| --- | --- | --- |
| A line inside two nested geometry collections | [Map's line builder](../../../autk-core/src/polyline-builder.ts#L85) emitted geometry for feature 0. [Compute's line builder](../../../autk-core/src/triangulator-polylines.ts#L178) warned and emitted none for the same explicit family. | A road shown on the map can be absent from a visibility calculation. |
| Nested point or polygon | Map inferred the correct family recursively, then the [point](../../../autk-core/src/triangulator-points.ts#L89) or [polygon](../../../autk-core/src/triangulator-polygons.ts#L342) builder skipped the nested child. The layer failed with an empty mesh. | Inference accepts geometry that construction cannot consume. |

## Proposed changes and acceptance tests

1. **Share geometry traversal and defaults.** Reuse a core iterator over supported leaves with their original feature and part indices. Apply it to point instances, polygon fills and borders, and both line paths. Keep [building part indices](../../../autk-core/src/building-feature.ts#L18) explicit and reject unsupported nesting consistently. Define the default line width once. Use the [building height resolver](BUILDING-HEIGHTS.md) for meshes and window sampling, with an explicit policy for missing heights.
2. **Extend the existing tests.** For each fixture above, compare direct map loading, DB export with its reported type, and compute for supported render types. Assert nonempty expected geometry, source offsets, effective dimensions and diagnostics. Include multipart features, holes, collapsed paths and reordered rows. Test the GPU path separately. [Plot](../../../autk-plot/src/plot-base-data.ts#L133) and [per-row compute](../../../autk-compute/src/pack-geometry.ts) should preserve source rows even when a feature has no renderable geometry. Keep their data paths independent of triangulation.

Use [matching input coordinates](VECTOR-LOADING.md) and a common origin. Compare the set of source features with nonempty geometry, including multiple chunks from one feature. Verify [map picking](MAP-PICKING.md) and [compute aggregation](COMPUTE-AGGREGATION.md) against that set.
