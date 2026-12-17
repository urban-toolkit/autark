# Map picking and source positions

[Coordination index](../02-COORDINATION.md)

## Where positions diverge

The [shared event contract](../../../autk-core/src/event-emitter.ts#L20) uses session feature IDs. [Map picking](../../../autk-map/src/map-picking.ts) resolves GPU components through their source positions. [Plot](../../../autk-plot/src/plot-base-data.ts) records the same IDs in `autkIds` before transforming the input rows.

In a local check with the workspace build of `autk-core`, both [points](../../../autk-core/src/triangulator-points.ts#L45) with a null middle geometry and [lines](../../../autk-core/src/polyline-builder.ts#L25) with a collapsed middle path produced components whose `featureIndex` values were `[0, 2]`.

| Input feature | Source position | Render component | Session ID |
| --- | ---: | ---: | --- |
| A, valid point | 0 | 0 | 41 |
| B, null geometry | 1 | — | 42 |
| C, valid point | 2 | 1 | 43 |

Picking component 1 selects ID 43. A plot ordered C/A resolves that ID to row 0. Sending the selection back highlights component 1. B remains addressable in the source index and has no highlight.

## Picking contract

Resolve each pick through `LayerComponent.featureIndex`. For the reverse path, find every render component for that source feature. Apply the same translation to click, hover, tooltip, highlight and visibility. Preserve explicit component access for raw [mesh inputs](../../../autk-map/src/api.ts#L191). The [session ID resolver](AUTK-ID.md) uses this translation after locating the source row.

[Triangles](../../../autk-map/src/pipeline-triangle-picking.ts), [sprites](../../../autk-map/src/pipeline-sprite-picking.ts) and [lines](../../../autk-map/src/pipeline-polyline.ts) encode the component number plus one. The [24-bit RGB representation](../../../autk-map/src/picking-color.ts) reserves zero for misses. Layers reject component counts above 16,777,215 before encoding.

## Acceptance tests

The [WebGPU browser test](../../../autk-map/test/render-order.webgpu.ts) picks C, hides it, clears the mask and checks both directions of the plot link. The [skipped picking tests](../../../autk-map/test/picking-skipped.test.ts) exercise multipart geometry, the last encodable component, overflow and outstanding reads during layer replacement.
