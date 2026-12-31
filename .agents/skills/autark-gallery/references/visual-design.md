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

## Show the default Autark UI design

Apply the [package design](../../../../autk-ui/README.md) to every page that
imports Autark UI, including [PLOT13](../../../../gallery/src/autk-plot/touch-charts.ts).
Load the package stylesheet. Keep controls inside an `autk-ui-root` and
scope plain HTML fallbacks outside it. Use public bindings for existing
elements when that is the lesson.

Reserve Gallery CSS for navigation, learning material and visualization
dimensions. The library owns control styling, spacing, tokens and responsive
placement. Avoid local overrides and decorative wrappers. If the standalone
component has the same defect, fix and test the default in its owning package.

### Place each control where it acts

- **Map tools** belong in a native toolbar or panel inside a
  [floating layout slot](../../../../gallery/src/autk-ui/map-layout.ts).
  Reserve room for the map menu, legend and attribution. For a single
  satellite toolbar, use top center and put the legend at bottom right.
  Place a width slider in a separate slot from the toolbar it resizes.
- **Panel actions** belong in that panel's header. Keep the shortest path
  to the task. If the map already supports inspection, use its hit and
  update the reading directly. When clearing is useful, offer one clear
  action for the shared selection. Use the marks themselves to show which features are selected.
- **Shared filters** belong in a panel separated from the views by the
  native grid gap. Keep frequent choices together. Move secondary controls
  into a popover, as with the hour range in
  [UI06](../../../../gallery/src/autk-ui/ui06.ts). When teaching a panel
  and a modal, give each a direct trigger and let the panel edit in place.
- **Paired views** use the native panel header, body and footer. Align
  corresponding bars even when only one header has an action. Use
  [`data-hide-when-ready`](../../../../gallery/src/example.ts) for a loading
  label that would compete with controls. Keep failures visible. Give each
  footer one useful reading, hint or caveat that adds to the controls.
  Shorten the text before increasing bar height.

### Let the layout determine the size

Use the workspace or grid's native separator for the entire resizable
region. Enable resizing at each supported dock position. Size each
plot to its visible tab when docking below or beside the map. For simultaneous charts,
resize the whole stack. In [UI04](../../../../gallery/src/autk-ui/ui04.ts)
the stack sets the row height. Size containment on the map body prevents
the canvas aspect ratio from stretching the row as its width changes.

Make the initial state demonstrate the behavior. [UI10](../../../../gallery/src/autk-ui/ui10.ts)
opens compact so the first drag reveals actions. Clamp widths to the free
space around map controls. Keep the reader's chosen width for when the
container expands again.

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
shared page shell. Inspect the reference at desktop and phone widths.
Use the shell's panel sizing for plain HTML and the
[native panels](#show-the-default-autark-ui-design) for Autark UI.

| Need | Reference | Inspect |
| --- | --- | --- |
| Map and linked chart | [PLOT08](../../../../gallery/src/autk-plot/plot08.ts) | Fill the available height, keep ticks visible and preserve state on resize |
| Multiple coordinated panels | [PLOT11](../../../../gallery/src/autk-plot/plot11.html) | Align panels and leave space for the longest status and both controls |
| Query details | [DB09](../../../../gallery/src/autk-db/db09.html) | Make the full predicate available without crowding the plot |

## Inspect transitions

Choose rows that apply to the change. Inspect the rendered page at desktop
width, on both sides of the relevant container breakpoint and on a narrow
phone (including 320 CSS pixels). Compare the initial view, the changed view
and the return path. Check the actual contents inside each panel.

| Interaction | Exercise | Evidence to check |
| --- | --- | --- |
| Toolbar | Wait for fonts, switch between short and long labels, move a slider between its limits (such as 0% and 100%) | At fixed available width the bar, inputs and neighboring buttons keep their bounds. Check padding, focus and disabled styles against the standalone controls. |
| Resize or dock | Drag both ways repeatedly, use keyboard limits, switch tabs and restore. Include a high-density display for canvas layouts. | The intended dimension changes. In a side-by-side layout, a horizontal drag preserves row height. The map stays level with the last chart. Axes remain visible without internal scrolling or a large empty strip. The brush, camera and selected IDs survive. |
| Overlay or compact mode | Open the menu, popover, panel or modal at both width limits. Use Escape and reopen. | Content and focus rings fit. After dismissal the map menu and credits are unobstructed. Focus returns to the trigger or its compact equivalent. The selection persists. |
| Loading or preview | Try slow, failed and empty results where relevant. Retry or reset. | Each state is observable even with cached data. Retry requests the same data. Reset restores the original result. Check both footers and the space left by a dismissed status. |

Use the [workspace tests](../../../../gallery/test/playwright/e2e/workspace.spec.ts)
for assertions on bounds, focus, component identity and state. Check for duplicate listeners,
legends and attribution after replacement. Verify the
[learning material](teaching-code.md) below the visualization in order,
with the focus first, then the collapsed program, related lessons and footer.
