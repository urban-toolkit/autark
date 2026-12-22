# 4. Restoring the question behind a chart brush

Urban Chronicles lets users return to a saved lot filter after changing the chart. The original implementation had to reconstruct a nonlinear scale and inspect SVG bars to put the selection rectangle back in the right place. The chart already knew how it had drawn those marks, but the application had to reconstruct that knowledge from the rendered result.

Consider a brush covering 2,000–5,000 square feet. On a linear axis from 0 to 10,000, that rectangle spans 20–50% of the chart. If the maximum doubles, replaying the same fractions selects 4,000–10,000. The rectangle looks familiar while the analytical question has changed.

## What Plot now restores

`setBrushExtent()` now accepts data coordinates. Plot uses the active scales to calculate the rectangle, including reversed axes and nonlinear scales. Existing pixel and normalized inputs still work. Which input to save depends on what the user expects to recover.

| What should survive a redraw? | What the application should keep |
| --- | --- |
| The same numeric interval or adjacent categories | The data bounds or category keys |
| The same fraction of the chart | A normalized rectangle, as in [Urban Pulse](../../usecases/src/pulse/plot.ts) |
| The exact same lots | Their session IDs, or durable keys resolved after a reload |

## Restore the lot area filter

Enable the corresponding brush event when creating the chart. Pass only `data` to project the saved interval onto the new axis. With the maximum at 20,000, Plot places the brush at 10–25% of the width.

```ts
import type { AutkPlot } from '@urban-toolkit/autk-plot'

export function restoreArea(plot: AutkPlot) {
  const result = plot.setBrushExtent({
    data: { x: { kind: 'numeric', domain: [2000, 5000] } },
  })
  if (!result.applied) console.warn(result.reason)
}
```

**Migration for numeric brushes.** Rename `range` to `domain` in event handlers and saved data bounds on both axes. The numbers stay in data units. Passing a complete old event extent can still replay its visual coordinates, so extract `data` when the values should govern restoration.

An interval partly inside the new domain appears clipped. Keep the original bounds for the database query. If the interval falls entirely outside the domain, Plot returns a reason and leaves the previous brush in place.

## Restore two districts and the selected lots within them

A user might select only some lots in districts A and B. The rectangle describes the two districts, while the IDs describe the exact lots. In the same file, pass both in one call.

```ts
import type { AutkId } from '@urban-toolkit/autk-core'

export function restoreDistricts(bars: AutkPlot, ids: readonly AutkId[]) {
  const result = bars.setBrushExtent({
    data: { x: { kind: 'categorical', keys: ['A', 'B'] } },
  }, { selection: ids })
  if (!result.applied) bars.setSelection(ids)
}
```

If the districts move apart, a single rectangle would include unrelated districts. The fallback highlights the saved lots and clears the rectangle. [Chronicles](../../usecases/src/chronicles/lot-filter-plots.ts) uses this pattern for disjoint bins. Replay is silent, so restoring a saved view does not trigger another user query.

## What happened to axis actions?

[Urbane](../../usecases/src/urbane/src/plot.ts) also needed to tell the map which parallel coordinates axis the user activated. The existing `PlotEvent.STYLE_CHANGE` already supplies the field key and style change for a click or keyboard action. Even axes with identical labels have distinct keys. A receiving plot applies `updateStyle(changes)` silently, avoiding a loop between views.

[Brush API](../../autk-plot/REFERENCE.md#restoring-a-brush) · [Next — Building analyses with Compute](05-COMPUTE.md)
