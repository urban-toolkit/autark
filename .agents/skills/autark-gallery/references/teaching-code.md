# Three ways to teach one operation

| Surface | Reader's question | Keep |
| --- | --- | --- |
| Live example | Why would I use this? | A real analysis and a visible response to an action |
| API in focus | Which public call matters? | The call and its essential arguments, assuming inputs exist |
| Minimal runnable example | How do I try it? | Public imports, real inputs, required setup, the operation and an observable result |

## Choose a UI lesson

Start from a working analysis that runs without Autark UI. Keep its data,
question and visualizations. Name the new action and the visible difference
it makes. Link the original first through `baseId`.

- **Keep a separate ID** when the reader can complete a distinct task.
  [UI03](../../../../gallery/src/autk-ui/ui03.ts) moves a tabbed view while
  preserving a brush. [UI04](../../../../gallery/src/autk-ui/ui04.ts) keeps
  both charts visible while the reader resizes their shared column.
- **Combine variants** when the task, evidence and outcome coincide. Teach
  bound controls together on one real filter. A different input widget or
  another setting saved to the URL rarely warrants a new page. Before
  removing a page, account for its useful behavior and
  [published links](repository-map.md#review-ui-coverage).
- **Use the guide** for supporting APIs that would add an unrelated action.
  [UI08](../../../../gallery/src/autk-ui/ui08.ts) needs one destination menu.
  The [district inspector](../../../../autk-ui/README.md#build-a-district-inspector)
  gives an icon button and tooltip a purpose of their own.

## Choose the call

Aim for one to four lines in the focus. Let the call determine its length.
Include a handler if the event is the lesson or two calls if their relationship
is the lesson. Use a constructor when the construction itself teaches something.
Compare nearby focuses before repeating a constructor with a different plot type.

- MAP06 reduces a camera tour to one camera change.
- PLOT03 highlights partial bars with `histogram.setSelection(neighborhoodIds)`.
  PLOT06 restores a brush in data units. PLOT09 links views with an event.
- PLOT10 uses `attributes.series` for groups in one collection. Its annotations
  reference a series and a bucket. PLOT12 uses statistical coordinates and a
  fit. The shared method serves two different purposes.

## Minimize the copy

Start from a blank TypeScript module. Add only what a reader needs to see
the effect. Delete each optional import, layer, query and control in turn.
A simple alternative dataset or interaction is fine when it preserves the
operation. Keep units, relevant defaults and any required plugin setup clear.

[PLOT13](../../../../gallery/source.ts) needs a map on the live page to
explain neighborhood shapes. A single scatterplot and a native checkbox
suffice to demonstrate `setTouchMode` in the copy. Keep the map when the
relationship with the plot is the operation, as in PLOT09.

For example, PLOT11 changes destination on the live map. The focus is
`plot.updateCollection(midtownEast)`. The copy loads two real summaries and
changes the same grouped chart after two seconds. A test checks that the
bar shares actually change.

- Outside UI, keep Gallery controls, status text, selectors and layout code
  out of both excerpts. Use literal options. A bare canvas, a chart host
  created by the program and native map or chart events are legitimate.
  DB06 runs both joins directly. MAP05 restores features without a page button.
- For UI, place the reusable control before `// Gallery` and mark up to four
  lines with `// Example focus` and `// End focus`. The
  [source generator](../../../../gallery/src/autk-ui/example-source.ts)
  extracts those lines and builds the copy from the same control. Supply
  its smallest working host and inputs in the matching case. Verify the
  action, keyboard path and cleanup outside the Gallery shell.
- Show observable output. A value logged on a cell click works for PLOT04.
  Include the click in the test. For a rendered result, assert a data value,
  changed mark or selection as well as successful startup.
- Compute programs use the same minimal format. For example, COMPUTE17 fits
  a classifier and prints five probabilities. The live map, calibration chart
  and custom scoring algorithm stay on the page.
