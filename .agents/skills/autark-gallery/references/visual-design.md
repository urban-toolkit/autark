# Design the live example

## Give the reader a first action

Write a short US English title naming the capability, such as “Brush parallel
axes.” Let the subtitle identify the result or the real-world comparison.
Use `tryIt` for the action and expected feedback. Keep all three distinct.

Choose the initial extent, filters and chart domains so a meaningful pattern
is visible on first load. Let the reader act directly on the data where
possible. PLOT11 uses the map to select a destination and arrows to move
between zones. Remove controls that repeat the same action without adding
accessibility or a useful alternative.

## Choose a working layout

Start from the closest working page. Reuse `gallery/example.css` and the
shared page shell. Inspect the reference at desktop and phone widths before
adding CSS. Keep module colors, typography, panel margins, headings, status
and help text consistent.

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
