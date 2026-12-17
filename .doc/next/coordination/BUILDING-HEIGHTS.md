# Building meshes and window viewpoints

[Coordination index](../02-COORDINATION.md)

## Implementation

Core's `resolveBuildingParts(feature)` exposes the original geometry index, inherited properties, base elevation and wall status for each part. Valid walls include the source tags and elevations in meters. Levels use 3.4 meters. Numeric prefixes are preserved. Missing or invalid walls produce no default mesh or windows. `TriangulatorBuildingWithWindows.resolveHeight` returns zero when there is no valid wall.

For analysis with estimated heights, set the same explicit height on the source part before building meshes and viewpoints. Map's opt-in random fallback is for display only. [DB round-trip tests](../../../autk-db/test/building-roundtrip.test.ts) compare wall and window elevations after export.

## Original investigation

## Reproduced difference

The local check at `039baff1` compared the core building mesh and window layout in Node 26.13.1. With `height: 12` and `min_height: 3`, the same footprint produced walls from 3 to 12 meters and 36 windows. Removing the height tags exposed the mismatch below.

| Input | Observed behavior | Consequence |
| --- | --- | --- |
| A 20 × 20 square building with no height tags, three requested floors | Default [building meshes](../../../autk-core/src/triangulator-buildings.ts#L70) contained no geometry. The [window layout](../../../autk-core/src/triangulator-windows.ts#L125) assumed 20 meters and generated 36 [compute viewpoints](../../../autk-compute/src/viewpoint.ts#L147). Map also offers a separate opt-in random fallback. | Sampling can create viewpoints on a facade missing from the rendered scene. |

## Proposed change

Use the [shared building height resolver](../07-MEASUREMENT.md#heights-should-agree-with-the-mesh) for both wall geometry and window sampling. Preserve the original part index. Resolve missing and invalid heights explicitly. If a fallback is requested for analysis, supply the same resolved height to both consumers.

The [massing helper](../../../usecases/src/shared/building-massing.ts) has two consumers. Share height rules while keeping DOM construction in the apps.

## Acceptance tests

Compare wall base, top and resulting window centers for explicit heights, levels, inherited attributes, missing heights and invalid parts. Repeat after a [DB round trip](../../../autk-db/test/building-roundtrip.test.ts). Verify every sampled facade has corresponding geometry under the selected policy.
