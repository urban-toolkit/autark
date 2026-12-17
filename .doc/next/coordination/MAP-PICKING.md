# Map picking and source positions

[Coordination index](../02-COORDINATION.md)

## Where positions diverge

The [shared event contract](../../../autk-core/src/event-emitter.ts#L20) describes `selection` as zero-based source feature indices. [Plot](../../../autk-plot/src/plot-base-data.ts#L133) assigns each input row its original offset in `autkIds`. [Map picking](../../../autk-map/src/map-picking.ts#L190) forwards a GPU component number. The two numbers coincide when the map emits one component per feature in input order.

In a local check with the workspace build of `autk-core`, both [points](../../../autk-core/src/triangulator-points.ts#L45) with a null middle geometry and [lines](../../../autk-core/src/polyline-builder.ts#L25) with a collapsed middle path produced components whose `featureIndex` values were `[0, 2]`.

| Input feature | Source position | Render component | Result of picking that component today |
| --- | ---: | ---: | --- |
| A, valid point | 0 | 0 | 0 identifies A |
| B, null geometry | 1 | — | No pickable geometry |
| C, valid point | 2 | 1 | 1 identifies B to a consumer reading `features[1]` |

The last column follows the current picking code. The reproduction exercised the builders. A browser test should verify the full GPU path in both directions. Today, passing plot position `2` back into a two-component sprite layer also misses C. A stable key lookup alone would still return source position `2`.

## Proposed change

Resolve each pick through `LayerComponent.featureIndex`. For the reverse path, find every render component for that source feature. Apply the same translation to click, hover, tooltip, highlight and visibility. Preserve explicit component access for raw [mesh inputs](../../../autk-map/src/api.ts#L191). The [session ID resolver](AUTK-ID.md) uses this translation after locating the source row.

[Triangles](../../../autk-map/src/pipeline-triangle-picking.ts#L300), [sprites](../../../autk-map/src/pipeline-sprite-picking.ts#L96) and [lines](../../../autk-map/src/pipeline-polyline.ts#L134) encode the component number plus one. Reserve zero for misses and reject values outside the [24-bit decoder](../../../autk-map/src/renderer.ts#L1005) range before encoding. Keep session IDs out of the picking buffer.

## Acceptance tests

Extend [skipped picking tests](../../../autk-map/test/picking-skipped.test.ts) and the browser harness. Pick C, hide C, then clear the mask. Verify B has no highlight. Repeat for multipart geometry, the last encodable component, overflow and an outstanding pick during layer replacement.
