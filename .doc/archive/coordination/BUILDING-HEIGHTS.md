# Building meshes and window viewpoints

[Coordination index](README.md)

## Implementation

Core's `resolveBuildingParts(feature)` exposes the original geometry index, inherited properties, base elevation and wall status for each part. Valid walls include the source tags and elevations in meters. Levels use 3.4 meters. Numeric prefixes are preserved. Missing or invalid walls produce no default mesh or windows. `TriangulatorBuildingWithWindows.resolveHeight` returns zero when there is no valid wall.

For analysis with estimated heights, set the same explicit height on the source part before building meshes and viewpoints. Map's opt-in random fallback is for display only. [DB round-trip tests](../../../autk-db/test/building-roundtrip.test.ts) compare wall and window elevations after export.

## OSM part ownership

The Shadows Manhattan extract includes One Worldwide Plaza (relation 2194968). Its roleless footprint carries both `building` and `building:part`. The [DB importer](../../../autk-db/src/internal/process-osm-buildings/use-case.ts) accepts such a footprint as an outline only when it is the sole candidate and covers all other building members, with at least one other member present. The existing unique containment check then associates 17 otherwise unassigned parts with the two declared members. This prevents competing shadow colors on coincident surfaces. Reload the OSM source and recompute per-building values after this change. Explicit GeoJSON feature ownership stays unchanged.

Home Insurance Plaza (relation 2104855) illustrates the reverse case. The relation contains two parts and omits the whole-building outline (way 278039452). Before clustering, DB checks unassigned whole buildings with the same nonempty name against the combined footprint of the declared parts. A unique exact match in both directions assigns the outline to the relation. This keeps the adjoining building at 66 John Street separate. Matching uses the original OSM geometries. The temporary union is used only for comparison.

## Exposed walls within a building

[Core](../../../autk-core/src/building-facades.ts) matches complete edges with exactly equal XY endpoints in either order, before local translation and float32 conversion. Each feature is processed independently. Single polygons skip matching. MultiPolygon members and courtyard rings participate alongside building parts.

For each shared edge, Core splits the wall at the participating bases and tops. Ring winding and courtyard membership determine which side is occupied. A band with material on both sides is internal. For a band occupied on one side, Core emits one wall, preferring the lowest base, then the highest top, then source order. Contiguous bands with the same owner merge. Flat and complex roofs retain their original caps and roof geometry.

Window layout intersects each original floor with these exposed bands. It retains the source feature, geometry, polygon, ring, edge, floor and horizontal window indices. A clipped sample is centered on the remaining strip and uses its height. If one floor has multiple visible strips, subsequent window IDs append `:1`, `:2` and so on from bottom to top. Fully hidden windows disappear. Recompute saved window analyses for affected buildings.

This operation does not snap nearby coordinates, split partially matching edges, intersect arbitrary solids or remove internal roofs and floors. The camera-facing lighting correction remains enabled for coincident surfaces.

### Local benchmark

The [benchmark](../../../autk-core/test/benchmark-facades.mjs) compares packed mesh creation against `c5c1ce31` with three warm-ups and nine measured runs per version. Counts use three sampling floors. Times exclude window generation. The Manhattan sample contains 358 source features, including 172 with repeated edges among valid parts. This cleanup trades extra CPU work for fewer triangles and exposed-only sampling on matched edges.

| Input | Triangles before → after | Windows before → after | Median CPU time before → after |
| --- | ---: | ---: | ---: |
| Lower Manhattan sample | 66,261 → 55,951 | 115,179 → 76,422 | 15.1 → 21.9 ms |
| 10,000 adjacent pairs | 200,000 → 160,000 | 240,000 → 180,000 | 17.3 → 17.4 ms |
| 160,000 single rectangles | 1,600,000 → 1,600,000 | Unmeasured | 80.1 → 83.6 ms |

Run after building Core. Omit the projected GeoJSON path for the synthetic cases.

```sh
node --expose-gc autk-core/test/benchmark-facades.mjs previous-core.mjs buildings.geojson
```

[Facade regressions](../../../autk-core/test/building-facades.test.ts) compare packed and chunked meshes with window placement, including raised parts, reversed rings and courtyards.

## Deferred building consistency diagnostic

In a future cycle, audit the full Manhattan dataset for coincident walls across features, duplicate footprints, orphan parts, overlapping building volumes and conflicting ownership. Report counts, source IDs and representative locations for each category. Use One Worldwide Plaza and Home Insurance Plaza as regression cases. Only automate corrections when ownership is unambiguous. Leave independent buildings separate and flag uncertain cases for review.

## Original investigation

## Reproduced difference

The local check at `039baff1` compared the core building mesh and window layout in Node 26.13.1. With `height: 12` and `min_height: 3`, the same footprint produced walls from 3 to 12 meters and 36 windows. Removing the height tags exposed the mismatch below.

| Input | Observed behavior | Consequence |
| --- | --- | --- |
| A 20 × 20 square building with no height tags, three requested floors | Default [building meshes](../../../autk-core/src/triangulator-buildings.ts#L70) contained no geometry. The [window layout](../../../autk-core/src/triangulator-windows.ts#L125) assumed 20 meters and generated 36 [compute viewpoints](../../../autk-compute/src/pipelines/render/viewpoint.ts). Map also offers a separate opt-in random fallback. | Sampling can create viewpoints on a facade missing from the rendered scene. |

## Proposed change

Use the [shared building height resolver](../../next/07-MEASUREMENT.md#heights-should-agree-with-the-mesh) for both wall geometry and window sampling. Preserve the original part index. Resolve missing and invalid heights explicitly. If a fallback is requested for analysis, supply the same resolved height to both consumers.

The [massing helper](../../../usecases/src/shared/building-massing.ts) has two consumers. Share height rules while keeping DOM construction in the apps.

## Acceptance tests

Compare wall base, top and resulting window centers for explicit heights, levels, inherited attributes, missing heights and invalid parts. Repeat after a [DB round trip](../../../autk-db/test/building-roundtrip.test.ts). Verify every sampled facade has corresponding geometry under the selected policy.
