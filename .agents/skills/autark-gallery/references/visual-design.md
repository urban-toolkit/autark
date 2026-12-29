# Design the live example

## Give the reader a first action

Write a short US English title naming the capability, such as “Brush parallel
axes.” Let the subtitle identify the result or the real-world comparison.
Use `tryIt` for the action and expected feedback. Avoid repeating gesture
instructions, definitions or formulas around the visualization. Retain units,
source credits, necessary caveats and accessible labels. Remove loading text
and its empty space on success while keeping errors visible.

Choose an initial extent, comparison or selection that makes the question
visible. Make the first action reveal something the reader can interpret.
For one selected feature, show its identity and relevant measurements. For
a group, prefer a useful range, rate or comparison over a scrolling list.
Make the scope clear when the selection is cleared.

## Decide what each view contributes

- Add a linked map when location, shape or spatial context helps explain a
  chart. Check that the public API supports the intended gesture. Let readers
  inspect a feature from the map and find it from the plot. Keep the current
  camera on plot interactions, including clearing and restoring selections.
  Frame the initial view once and offer explicit fit actions when useful.
  Camera tours and other navigation lessons can intentionally move the view.
- For tap-to-inspect, read the feature event's `hit`. A highlighted feature
  can drop out of the toggled `selection` when tapped. Use the selection for
  a group operation. See [PLOT13](../../../../gallery/src/autk-plot/touch-charts.ts).
- When comparing imagery over the same place, reuse the relevant vector
  context. [MAP16 and MAP18](../../../../gallery/src/autk-map/sentinel-context.ts)
  share land, parks, water and streets. Set layer order explicitly so lowering
  raster opacity reveals those features. Keep a selection grid above the image
  when it explains the area being measured.

## Choose a working layout

Start from the closest working page. Reuse `gallery/example.css` and the
shared page shell. Inspect the reference at desktop and phone widths before
adding CSS. Reuse the shared `.panel-header` and `.panel-footer` sizing.
Keep the footer to a compact reading or hint. Shorten the copy before
increasing panel height. Put longer explanations in the guide when needed.

| Need | Reference | Inspect |
| --- | --- | --- |
| Map and linked chart | [PLOT08](../../../../gallery/src/autk-plot/plot08.ts) | Fill the available height, keep ticks visible and preserve state on resize |
| Multiple coordinated panels | [PLOT11](../../../../gallery/src/autk-plot/plot11.html) | Align panels and leave space for the longest status and both controls |
| Query details | [DB09](../../../../gallery/src/autk-db/db09.html) | Make the full predicate available without crowding the plot |
| UI interaction | [Workspace tests](../../../../gallery/test/playwright/e2e/workspace.spec.ts) | Preserve focus, input and component instances when moving a view |

## Inspect transitions

- Check desktop, a width near the relevant layout breakpoint, and mobile.
  Look at the panel contents too. A page can fit while an axis label,
  status, legend or keyboard focus ring is clipped.
- Exercise loading, ready, selected and cleared states where supported.
  Check an alternate input and return to the original. Verify one set of
  listeners, legends and attribution. Dispose resources on replacement.
- For UI, exercise the actual keyboard path, including focus after resizing
  or retrying. Verify that selection survives a layout change when intended.
- Keep the shared order below the visualization. The focus precedes the
  collapsed program, related lessons and footer. For a UI adaptation, make
  the original analysis easy to reach and confirm the rendered links.
