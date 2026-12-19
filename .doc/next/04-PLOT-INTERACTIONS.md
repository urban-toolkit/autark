# 4. Restore analytical brushes and expose axis actions

[Takeaways](AUTARK-TAKEAWAYS.md) · [Predicate semantics](03-ANALYTICAL-WORKFLOWS.md) · [Next — compute](05-COMPUTE.md)

## Implementation status

**Implemented on `feat/plot-interactions`.** [`setBrushExtent`](../../autk-plot/REFERENCE.md#restoring-a-brush) now accepts a data-only input. Existing pixel and normalized calls retain their behavior. The original audit at `f4a8fa2d` found that axis actions were already covered by style events.

| Area | Outcome |
| --- | --- |
| Data coordinates | [Brush axes](../../autk-plot/src/brush-axis.ts) read and project numeric ranges and category keys using the resolved chart scales. |
| Urban Chronicles | [Lot filters](../../usecases/src/chronicles/lot-filter-plots.ts) restore symlog ranges and bin keys directly. Disjoint bins retain a selection without a rectangle. |
| TaxiVis | [Scatter and histogram](../../usecases/src/taxivis/autkplot.ts) restore numeric bounds and inclusive bin keys. Application SQL still owns overflow semantics. |
| Urban Pulse | Preserve normalized box replay with explicit session IDs. |
| Urbane | Preserve `PlotEvent.STYLE_CHANGE` and `MapEvent.STYLE_CHANGE`. No extra axis callback is needed. |

## What the seven extensions reveal

| App | Extension | Interaction to support in the library | App-owned behavior |
| --- | --- | --- | --- |
| [TaxiVis](../../usecases/src/taxivis/autkplot.ts) | Lines and histogram | Restore intervals and inclusive bin edges | Overlapping queries, missing hours, time-window shading |
| [Pulse](../../usecases/src/pulse/plot.ts) | Similarity and beats | Preserve an exact selection alongside a box | Rank components, binary beats and time-bin actions |
| [Chronicles](../../usecases/src/chronicles/matrix-plot.ts) | Matrix, [lineage](../../usecases/src/chronicles/lineage-timeline.ts) and [footprints](../../usecases/src/chronicles/parcel-history-plot.ts) | Stable provenance, keyboard focus and selection across redraws | Missing observations, parcel links and hierarchy |

## Three meanings of restoration

A brush from x = 20 to 40 on a 0–100 axis occupies 20–40% of the width. Change the domain to 0–200. A screen-relative box still occupies 20–40% but now covers values 40–80. Restoring the original question requires 10–20%. Restoring an exact cohort after replacing a sample requires resolving saved keys against the new collection. None of these meanings implies the other two.

**Current API example.** This mirrors [Pulse's box replay](../../usecases/src/pulse/plot.ts#L339). Pass the already resolved session IDs with the box. Calling `setSelection` afterward would erase the brush.

```ts
import type { AutkId } from '@urban-toolkit/autk-core'
import type { AutkPlot } from '@urban-toolkit/autk-plot'

export function restoreBox(plot: AutkPlot, ids: readonly AutkId[]) {
  plot.setBrushExtent({
    pixels: {},
    normalized: { x: [0.2, 0.4], y: [0.1, 0.9] }
  }, { selection: ids })
}
```

## Restore the same data interval

```ts
import type { AutkPlot } from '@urban-toolkit/autk-plot'

export function restoreArea(plot: AutkPlot) {
  return plot.setBrushExtent({
    data: { x: { kind: 'numeric', domain: [2000, 5000] } }
  })
}
```

Use `domain` for numeric bounds in data units and `pixels` for visual coordinates. The [next release notes](../RELEASE-NEXT.md) cover the breaking rename from `range` to `domain`.

Passing an entire event extent keeps the original normalized or pixel replay behavior. To use the current scales, pass only `data` and the optional `dimension`. Handle a rejected replay explicitly. A chart cannot represent disjoint categories with one rectangle.

The implemented [color change event](../../autk-plot/REFERENCE.md#linking-an-axis-color-to-another-view) uses the existing `PlotEvent` emitter. Plot sends the dimension key even when two axes share a visible label. Click, Enter and Space each emit once. `updateStyle` applies incoming changes silently. [Urbane’s WebGPU test](../../usecases/test/urbane/urbane-colors.webgpu.ts) covers both directions.

### Rules for brush replay

- **Numeric.** Validate finite ordered endpoints, project through the active scale and sort pixel positions after projection. This handles reversed y and non-linear scales. Clip partial overlap for display and retain the original predicate in app state. A wholly outside interval leaves the plot unchanged and returns a reason.
- **Categorical.** Match keys against the current domain and include full bands for adjacent keys. Reject missing or disjoint keys without moving the brush. Callers can clear the old brush and highlight the actual IDs instead.
- **Histogram.** For inclusive bin indices 3 through 5, draw from edge 3 to edge 6. An overflow bin represents an unbounded data interval. The [query compiler](03-ANALYTICAL-WORKFLOWS.md) owns that meaning. A custom histogram needs to provide edge information or use its current normalized path.
- **State.** A null brush clears. A valid rectangle with zero matching rows stays visible. Explicit IDs override geometric hit-testing. Never publish a second user brush event during replay. Reapply saved dimensions only to their matching axes.

## Regression coverage

- [Plot brush tests](../../autk-plot/test/brush-extent.browser.ts) cover symlog round trips, reversed axes, changed domains and widths, clipping, empty selections, unsupported scales, named axes and unpadded bins.
- [Chronicles](../../usecases/test/browser/urban-chronicles-matrix.browser.ts) checks adjacent and disjoint bins with reordered session IDs.
- [TaxiVis](../../usecases/test/browser/taxivis-brush.browser.ts) checks silent restoration of a scatterplot and the last two histogram bins.
- [Pulse](../../usecases/test/browser/urban-pulse-rank-brush.browser.ts) retains normalized replay. [Urbane](../../usecases/test/browser/urbane-axis.browser.ts) covers keyboard actions and resizing.

**Defer broader chart APIs.** Exercise `checkPlot` and `checkTransform` on the registrations and `updateCollection` for data-only changes. Seek a second paged-view consumer before promoting matrix navigation. Count external SVG reads and reconstructed scales eliminated, alongside selection correctness.
