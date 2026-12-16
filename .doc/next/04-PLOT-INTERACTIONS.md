# 4. Restore analytical brushes and expose axis actions

[Takeaways](AUTARK-TAKEAWAYS.md) · [Predicate semantics](03-ANALYTICAL-WORKFLOWS.md) · [Next — compute](05-COMPUTE.md)

**Decision.** Add a data-space counterpart to `setBrushExtent` in `autk-plot`. Use the chart's resolved scales for both directions of conversion. Independently expose a typed dimension action for parallel coordinates. Preserve the existing extension system for specialized marks.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Plot emits data extents but replay requires screen coordinates | Missing library capability | Add data-space replay to `autk-plot`. Chronicles' scale reconstruction and SVG reads are workarounds. |
| Urbane reads D3-bound data from axis labels | Missing library capability | Add a public axis activation event. Urbane continues to own the recoloring action. |
| Pulse restores a screen-relative rectangle and an exact cohort | Application responsibility · supported workflow | Keep the existing normalized replay API and saved-ID path. The app decides which representation to restore. |
| Paged navigation and changing chart configuration require local work | Library usability gap · candidate | Try existing extension and update APIs first. Gather evidence from multiple consumers before adding a generic navigation or update API. |

## What the seven extensions reveal

| App | Extension | Interaction to support in the library | App-owned behavior |
| --- | --- | --- | --- |
| [TaxiVis](../../usecases/src/taxivis/autkplot.ts) | Lines and histogram | Restore intervals and inclusive bin edges | Overlapping queries, missing hours, time-window shading |
| [Pulse](../../usecases/src/urban-pulse/plot.ts) | Similarity and beats | Preserve an exact selection alongside a box | Rank components, binary beats and time-bin actions |
| [Chronicles](../../usecases/src/urban-chronicles/matrix-plot.ts) | Matrix, [lineage](../../usecases/src/urban-chronicles/lineage-timeline.ts) and [footprints](../../usecases/src/urban-chronicles/parcel-history-plot.ts) | Stable provenance, keyboard focus and selection across redraws | Missing observations, parcel links and hierarchy |

The clearest gaps also affect built-in charts. [Chronicles' bar chart](../../usecases/src/urban-chronicles/lot-filter-plots.ts#L297) measures SVG rectangles. Its scatterplot [rebuilds D3 symlog scales](../../usecases/src/urban-chronicles/lot-filter-plots.ts#L398). [Urbane](../../usecases/src/urbane/plot.ts#L62) reads a private D3 field on an SVG label. All three operations depend on implementation details the plot already knows.

## Three meanings of restoration

A brush from x = 20 to 40 on a 0–100 axis occupies 20–40% of the width. Change the domain to 0–200. A screen-relative box still occupies 20–40% but now covers values 40–80. Restoring the original question requires 10–20%. Restoring an exact cohort after replacing a sample requires resolving saved keys against the new collection. None of these meanings implies the other two.

**Current API example.** This mirrors [Pulse's box replay](../../usecases/src/urban-pulse/plot.ts#L350). Pass the already resolved source indices with the box. Calling `setSelection` afterward would erase the brush.

```ts
import type { AutkPlot } from '@urban-toolkit/autk-plot'

export function restoreBox(plot: AutkPlot, indices: readonly number[]) {
  plot.setBrushExtent({
    pixels: {},
    normalized: { x: [0.2, 0.4], y: [0.1, 0.9] }
  }, { selection: indices })
}
```

## Proposed interaction API

Use the existing [brush axis types](../../autk-plot/src/types-events.ts) and keep the current API's silent replay behavior. A separate method makes the unit of the saved bounds unambiguous.

```ts
import type { BrushExtent } from '@urban-toolkit/autk-plot'

type DataBrush = {
  data: NonNullable<BrushExtent['data']>
  dimension?: string
}
type Replay =
  | { applied: true; clipped: boolean }
  | { applied: false; reason: 'no-scale' | 'outside' | 'disjoint' | 'invalid' }

interface ProposedPlot {
  setDataBrush(brush: DataBrush | null, options?: {
    selection?: readonly number[]
  }): Replay
  onAxisActivate(receive: (event: {
    dimension: string; input: 'pointer' | 'keyboard'
  }) => void): () => void
}

export function restoreArea(plot: ProposedPlot) {
  return plot.setDataBrush({
    data: { x: { kind: 'numeric', range: [2000, 5000] } }
  })
}
```

Prefer integrating the axis callback with the existing `PlotEvent` emitter when adding the typed event. The sketch shows the event payload and unsubscribe obligation. Send the dimension key even when two axes have the same visible label. Support click, Enter and Space, retain focus through redraw, and emit once per action.

### Rules for brush replay

- **Numeric.** Validate finite ordered endpoints, project through the active scale and sort pixel positions after projection. This handles reversed y and non-linear scales. Clip partial overlap for display and retain the original predicate in app state. A wholly outside interval leaves the plot unchanged and returns a reason.
- **Categorical.** Match keys against the current domain and include full bands for adjacent keys. Reject missing or disjoint keys without moving the brush. Callers can clear the old brush and highlight the actual IDs instead.
- **Histogram.** For inclusive bin indices 3 through 5, draw from edge 3 to edge 6. An overflow bin represents an unbounded data interval. The [query compiler](03-ANALYTICAL-WORKFLOWS.md) owns that meaning. A custom histogram needs to provide edge information or use its current normalized path.
- **State.** A null brush clears. A valid rectangle with zero matching rows stays visible. Explicit IDs override geometric hit-testing. Never publish a second user brush event during replay. Reapply saved dimensions only to their matching axes.

## Implementation roadmap

1. **Extend scale registration.** The [registered plot host](../../autk-plot/src/plots/registered.ts#L1155) keeps pixel-to-data functions keyed by side and dimension. Store the forward projection alongside each inverse, rebuild both on redraw and keep scale objects private.
2. **Add the public method.** Validate every axis before mutating state. Delegate the final pixel move to the [interactive base](../../autk-plot/src/plot-base-interactive.ts#L326). Route the public [wrapper](../../autk-plot/src/plot.ts) through the same implementation.
3. **Verify in the browser.** Extend [brush extent tests](../../autk-plot/test/brush-extent.browser.ts) with round trips at two sizes, changed domains, reversed y, symlog crossing zero, missing categories and unsupported custom scales. Require identical selected IDs on unchanged data and no emitted replay events.
4. **Remove one workaround per pilot.** Replace Chronicles' scale reconstruction first. Try its categorical bars next, preserving the existing noncontiguous fallback. Retain [Pulse's normalized replay tests](../../usecases/test/browser/urban-pulse-rank-brush.browser.ts). Add axis activation independently and remove Urbane's label query only after keyboard and resize checks pass.

**Defer broader chart APIs.** Exercise `checkPlot` and `checkTransform` on the registrations and `updateCollection` for data-only changes. Seek a second paged-view consumer before promoting matrix navigation. Count external SVG reads and reconstructed scales eliminated, alongside selection correctness.
