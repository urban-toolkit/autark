# 6. Build consistent workspaces and coordinate asynchronous updates

[Takeaways](AUTARK-TAKEAWAYS.md) · [Coordination](02-COORDINATION.md) · [Next — measurement](07-MEASUREMENT.md)

The [five-application interface audit](../archive/workspace-ui/INTERFACE-AUDIT.md) found that Pulse used Autark's state and URL helpers while maintaining its own controls and styles. The first pilot uses [public UI components](../../autk-ui/README.md#keep-a-chart-mounted-across-tab-changes) to separate reusable interaction behavior from the analytical decisions that belong to Pulse.

## What belongs in the library

Standard controls should look and behave consistently wherever an application places them. Authors can start with a complete control, attach the same behavior to existing elements, or combine lower-level helpers for a new interaction. The application owns data, layout choices and analytical policy.

```text
autk-ui/src
├── state/          Choices, codecs, URL, camera and region state
├── interaction/    Selection, fields, keyboard, focus, dismissal and positioning
├── layout/         Stack, row, grid and overlay primitives
├── workspace/      Regions, placement, responsive presentation and saved arrangements
├── components/     Actions, inputs, navigation, summaries, feedback and overlays
├── styles/         Tokens, typography, layout, controls, states and responsive rules
└── coordination/   Latest, Opening and linked
```

The package root exports state and coordination and works without a browser. Browser code imports the [DOM API](../../autk-ui/src/dom.ts) and the public stylesheet. The [user guide](../../autk-ui/README.md#layouts--panels-urban-toolkitautk-uidom) lists the controls and shows how to combine them.

### From a standard control to a custom interaction

Try these [gallery](../../gallery/catalog.ts) examples in order. Each runs without a map, GPU or remote data and includes a standalone TypeScript program.

| Example | What to try |
| --- | --- |
| [U09 · Layer properties](../../gallery/src/autk-ui/layer-fields.ts) | Connect a switch and four native input types to one model. |
| [U10 · Filters](../../gallery/src/autk-ui/filter-controls.ts) | Change a radio group and watch the selector follow. Narrow the container to stack the panes. |
| [U11 · Results](../../gallery/src/autk-ui/result-summary.ts) | Update individual metrics and expand a comparison table. |
| [U12 · Commands](../../gallery/src/autk-ui/workspace-actions.ts) | Navigate a menu with arrows, Home and End. |
| [U13 · Feedback](../../gallery/src/autk-ui/request-feedback.ts) | Try a failed or empty request, then retry. |
| [U14 · Existing fields](../../gallery/src/autk-ui/existing-controls.ts) | Preserve a text area across tab changes. |
| [U15 · Existing overlays](../../gallery/src/autk-ui/existing-overlays.ts) | Press Escape twice to close a dialog and then its drawer. |
| [U16 · Custom picker](../../gallery/src/autk-ui/custom-interaction.ts) | Reuse navigation, positioning, dismissal and focus management for a new control. |
| [U17 · Responsive inspector](../../gallery/src/autk-ui/responsive-inspector.ts) | Select a district and collapse the coverage panel. Reopen it and narrow the window to try the two heights. |

## Adapting the same workspace

A narrow map needs room for exploration. Stacking every desktop control on a new row leaves little space for data. Keep the original views in place and let the surrounding controls change presentation as their container resizes.

| Component | Adaptation |
| --- | --- |
| `gridLayout` and `bindGrid` | Make an independent row or column resizable or collapsible. Each template can give the same region different snap points. |
| `bar` | Fill a grid cell and wrap actions when needed. Stay compact in a floating slot. |
| `floatingLayout` | Use `compactHeader` for a short brand and navigation, or `'center'` for a caption between icon-sized controls. |
| `drawer` | Enable `adaptive` for a bottom sheet in narrow portrait hosts. Set `resizable` for an adjustable side panel. |
| `toolbar` | With `overflow: 'auto'`, the lowest-priority actions move into a More options dialog. |
| `segmented` | Enable `adaptive` to replace the visible buttons with a native selector. The same application actions run in both presentations. |
| `select` | Standard and compact selectors share an anchored menu that opens above or below the field. Browsers without customizable selects retain their system picker. |
| `panel` | Titles and toolbars wrap automatically. The body scrolls within its bounds. |

A docked inspector is a use of the grid. In [U17](../../gallery/src/autk-ui/responsive-inspector.ts) the coverage panel shares the available space with a district list. Use the panel's own control to collapse it. Selecting a district expands it again. Each layout retains the user's last position. Try collapsing it on a narrow screen and widening the window again.

```ts
// Application behavior after the user selects a district
release.regions.details.expand()
```

The [grid guide](../../autk-ui/README.md#fit-a-workspace-to-its-container) shows how to set the minimum space for each view, add a heading and choose initial collapse and snap points per layout. Use a drawer for a temporary overlay. Both use `sizeState()` for sizing preferences and `bindResize()` for direct interaction.

[U18 · Adaptive controls](../../gallery/src/autk-ui/adaptive-controls.ts) shows how to attach these behaviors to existing markup. Drag the example's right edge or use the arrow keys on the separator. The [component guide](../../autk-ui/README.md#adapt-controls-without-rebuilding-a-view) shows the higher-level APIs. [Browser tests](../../autk-ui/test/browser/adaptive.spec.ts) check dragging, focus, selection and node identity in embedded hosts.

## One workspace, two presentations

[U19](../../gallery/src/autk-ui/move-panels.ts) shows why placement belongs to the workspace. Move the statistics while editing a note, then restore the original arrangement. The same input retains its text. Desktop and mobile preferences can travel together in one JSON snapshot. The application decides whether to persist it.

[U20](../../gallery/src/autk-ui/map-controls.ts) uses WebGPU and the gallery's Manhattan dataset. It mounts the layer panel in a desktop dock and the legend below the map. Narrowing the host moves the layers into the inspector while the scale stays accessible. The optional [integration adapters](../../autk/src/map-ui.ts) use the same [map models](../../autk-map/src/controls.ts) as the independent map UI. No map dependency enters the UI package.

## Pulse pilot

Switching from Rank Overview to Similarity Search should leave the existing brush intact. [Pulse](../../usecases/src/pulse/ui.ts) now passes its buttons and mounted plot panels to `bindTabs()`. Both `tabs()` and `bindTabs()` share keyboard navigation, focus, ARIA relationships, and visibility. Pulse decides when selecting a map region opens Similarity Search and which filters to clear.

The [page](../../usecases/src/pulse/main.html) uses shared panel, toolbar, badge, and control styles. Beat controls, per-city progress, retries, and directory rows use the DOM API. Each row stays mounted while the user changes the selection.

The [workspace binding](../../usecases/src/pulse/layout.ts) gives the full-width title bar its own row above both maps. The divider carries the collapse and expand control. The title bar contains only the application identity. On desktop the region starts to the right of the maps. Below 1,121 pixels it starts collapsed at the bottom so both cities are visible. Users can drag the divider or use the arrow keys to give the inspector more space. A new map query opens it directly to Similarity Search. The grid remembers each layout's position independently.

[Local CSS](../../usecases/src/pulse/main.css) handles city colors, plot arrangement, and time labels aligned with the beat marks. The shared grid manages sizing and the toolbar moves lower-priority beat controls into an overflow menu.

## Urbane pilot

**Autark UI owns the default appearance of standard interface elements.** Before adding local CSS, ask whether the same rule would be useful in an unrelated application. A field's focus ring, a drawer's background and a tab's selected state belong in the library. The location of the inspector relative to Manhattan's map legend depends on the application.

The [page](../../usecases/src/urbane/main.html) uses the public stylesheet for navigation, buttons, fields, sections, tabs, the drawer, feedback and table typography. [Local styles](../../usecases/src/urbane/main.css) size chart hosts, keep the first plot column visible, arrange building dimensions and encode impact categories.

Urbane uses a floating drawer on desktop so users can compare designs without changing the map viewport. Pulse dedicates a grid column to its charts. Both [Urbane](../../usecases/src/urbane/src/ui/workspace.ts) and [Pulse](../../usecases/src/pulse/layout.ts) use the [same workspace binding](../../autk-ui/src/workspace/workspace.ts). On phones the inspector opens over the map, with the legend pinned above it. Opening either keeps the map viewport fixed. Tap **Inspector** to open it or use its chevron to collapse it. Pulse uses explicit 40% and 80% stops for the two charts. Urbane fits the current tab, site editor, or results to the available height. Resizing a view saves its preferred height. Desktop width is shared across modes.

At widths up to 960 pixels, Urbane moves its existing charts and form into the bottom panel. A short hint sits beside the mode selector on the map. The display toolbar and **Map legend** occupy separate rows above the inspector. Both stay accessible when the inspector is collapsed. Closing the inspector leaves the map available for selection and drawing. An explicit inspector state in the URL takes precedence over the default layout.

### Keeping the map readable

Urbane and Pulse both use `legendPanel(map.controls.legend)` with native controls hidden. Urbane places the desktop legend in the lower-right grid cell, matching the standalone map's floating card. The inspector ends above the card, even when Impact mode needs extra space for site and change categories. Closing the inspector leaves the legend visible. On phones the same legend becomes a disclosure below the display toolbar. Pulse shows one shared density scale in the lower-right corner of the San Francisco map on desktop. On phones it moves below both maps. Each city has its own integrated selection toolbar.

| Stylesheet | Before | After |
| --- | ---: | ---: |
| Urbane | 900 | 123 |
| Pulse | 488 | 119 |
| Shadows | 711 | 49 |
| Shared UI source, including tokens | 833 | 2,006 |

The initial estimate for Urbane was 250–350 lines. This comparison counts nonblank source lines including comments against the [audit baseline](../archive/workspace-ui/INTERFACE-AUDIT.md#source-footprint). The three applications use the same shared stylesheet. It excludes compiled copies, unchanged use-case helpers and inline rendering styles. These counts describe maintenance scope. The acceptance test is whether standard controls work and look consistent without local styling.

### How to choose a public component

Keep the DOM-free root import for state, codecs and coordination. Import controls from `@urban-toolkit/autk-ui/dom` and styling from `@urban-toolkit/autk-ui/styles.css`.

| Need | Use |
| --- | --- |
| Arrange controls and panels | `row`, `stack`, `split`, `toolbar`, `section` |
| Align a label, input, readout and secondary action | `field` for labeled inputs and `controlRow` for a compact group |
| Create a complete control | `tabs`, `drawer`, `rangeSlider`, `segmented`, `toggles` |
| Keep existing markup and attach the same behavior | `bindTabs`, `bindDrawer`, `bindRange`, `bindSegmented` |
| Apply the same design to static markup | `.autk-section`, `.autk-field`, `.autk-card`, `.autk-table-theme` and the standard button, tab and panel classes |

**Inspector.** [Urbane](../../usecases/src/urbane/src/ui/workspace.ts) keeps the existing chart hosts mounted when switching tabs. The drawer binding updates its trigger, makes the closed inspector inert and returns keyboard focus. Urbane reserves Escape for footprint drawing when that tool is active and stores the inspector state in browser history.

**Indicator controls.** The [weight row](../../usecases/src/urbane/src/ui/indicators.ts) uses a native slider and a separate numeric readout. The public binding synchronizes them. Urbane knows which axes are active and how much of the weight budget remains. Its `choices` edit hook clamps each edit before scoring.

```ts
import { bindRange, controlRow } from '@urban-toolkit/autk-ui/dom'

// The caller supplies the weight model and existing DOM elements.
const unbind = bindRange(view, 'weight', {
  input: slider, readout: amount, label: 'Accessibility weight',
  min: 0, max: 1, step: 0.001, format: value => value.toFixed(3),
})
const line = controlRow({ leading: enabled, content: slider, value: amount, trailing: invert })
host.append(line.element)
```

Call `unbind()` when replacing the row. Even when the user drags past the limit and the model stays at the same value, the slider returns to the accepted value.

### Where to make changes

- [Tokens](../../autk-ui/src/styles/tokens.css) define sizes, spacing, colors and typography. [Component styles](../../autk-ui/src/styles.css) and [composition styles](../../autk-ui/src/styles/composition.css) use them. The build bundles internal styles into the existing stylesheet export.
- [Composition helpers](../../autk-ui/src/layout/composition.ts) arrange caller-owned elements. [Control bindings](../../autk-ui/src/interaction/selection.ts) and the [drawer binding](../../autk-ui/src/interaction/drawer.ts) also power generated controls.
- [Browser checks](../../usecases/test/browser/ui-composition.browser.ts) cover local theme overrides, responsive splits, clamped edits, focus and disposal. [Urbane layout checks](../../usecases/test/browser/urbane-camera-layout.browser.ts) verify overlay clearance and pointer targets while preserving the map viewport.

[Component tests](../../usecases/test/browser/ui-catalog.browser.ts) check native semantics, nested dismissal, focus return and clipping. The [gallery check](../../autk-ui/test/gallery-examples.test.ts) compiles the standalone programs and checks coverage of the public DOM functions.

### Verifying the public API

The [component contracts](../../autk-ui/COMPONENTS.md) describe appearance, interaction, accessibility and the test fixture for each component. The [browser suite](../../autk-ui/test/browser/contracts.spec.ts) runs with Chromium, Firefox and WebKit. It checks keyboard and touch input, runs axe on wide and narrow hosts, and exercises nested overlays. [Geometry tests](../../autk-ui/test/browser/layout.spec.ts) resize the host and legend independently. [Visual checks](../../autk-ui/test/browser/visual.spec.ts) compare macOS Chromium against reviewed screenshots.

The public [overlay binding](../../autk-ui/src/interaction/overlay.ts) coordinates dismissal and focus across drawers, dialogs, menus, popovers and tooltips. An application can use the same binding for its own markup. It chooses the content and decides whether Escape should defer to a tool such as footprint drawing.

## Shadows

At a width of 390 pixels, the [original interface](../archive/workspace-ui/INTERFACE-AUDIT.md) placed the date field over both color sliders. Closing the inspector also returned users to City. For someone drawing a study area, making room for the map meant abandoning Local.

The [workspace](../../usecases/src/shadows/src/ui/layout.ts) now separates panel visibility from [analysis mode](../../usecases/src/shadows/src/ui/workspace.ts). Try **Local → Draw polygon** on a phone. The inspector collapses to free the map. Finish the polygon or press Escape to return to the editor. The selected mode stays Local.

| Region | Desktop | Phone |
| --- | --- | --- |
| Title and navigation | Brand at upper left and mode buttons at top center | Full-width title and a separate mode selector on the map |
| Run controls | **City → Analysis** contains the period, metric and **Run** | Same controls in the City inspector |
| Color key | Compact legend below the inspector with expandable **Color range** controls | **Map legend** and **Color range** above the inspector |
| Inspector | Floating right drawer that fits the active tab within the space above the legend | Bottom overlay that fits the same content below the pinned controls |

In **Impact → Analysis**, demolish a building and add a block in the **Geometry** section. The inspector grows until it runs out of room, then the body scrolls. This is the [default sizing behavior](../../autk-ui/README.md#remember-inspector-sizes). Try resizing the geometry editor and closing it. The summary keeps its own height. In **Monthly**, expanding **Weights** also has a separate height. Shadows sets a `sizeKey` for each presentation to save one desktop width and independent desktop and phone heights in local browser storage. Switching tabs or reloading restores your choice. Double-click the handle or focus it and press Enter to return that dimension to automatic sizing.

Shadows, Urbane and Pulse use the default mobile inspector overlay. Drag the inspector up and watch a point near the top of the map. Its position and scale stay fixed while the legend follows the inspector. Set `mobile.inspector.behavior` to `'dock'` when the background should resize to the remaining space.

Start a calculation and watch the map. A progress banner shows the spinner, current step and **Cancel**. Progress and drawing hints share the bottom center of the map. On short desktop windows, they sit above the legend beside the inspector. When the mobile inspector leaves room for only one row, progress shares that row with the mode selector.

- **City → Analysis** shows the [period controls](../../usecases/src/shadows/src/ui/period.ts) directly. Local and Impact reuse the selected dates, daily window in New York time and metric.
- **Monthly** keeps the active study area and mode. Existing `#monthly=1` links open the tab. The app samples the twelve months at startup. Changing a weight to a valid value enables **Recompute**, which updates scores from [cached areas](../../usecases/src/shadows/src/ui/monthly.ts). Tab changes keep the chart hosts mounted.
- **Color range** in the map legend changes the scale of the current result. City and Local share an ordered interval in minutes. An Impact comparison uses independent limits for removed and added shadow. Editing the next period leaves the displayed scale intact.

The [browser test](../../usecases/test/browser/shadows-workspace.browser.ts) checks focus, restored links, tab changes, drawing, cancellation with the inspector closed and pointer access to both sliders.

## Asynchronous updates

**Decision.** Keep `autk-ui` framework-independent. Document three separate responsibilities for starting work, scheduling requests and deciding which result can update the screen. Pilot a small queue in Pulse. Handle exclusive workspace access in DB and preserve existing URL formats through optional adapters.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Pulse manages one active bin request and one replaceable pending request | Missing library capability · candidate | Prototype request coalescing in the app. Promote it to UI after identifying a second equivalent consumer. `Latest` already handles stale results. |
| Pulse serializes schema switches across both cities | Missing library capability · candidate | Evaluate exclusive workspace scopes in DB. Pulse's existing queue supplies serialization. |
| Raw queries lack a cancellation option | Missing library capability | Treat cooperative cancellation as a separate DB concern. UI tickets can already prevent stale results from reaching the screen. |
| Camera and ring URL codecs | Implemented in Group C | UI validates and serializes. Apps choose precision, history and restoration policy. |
| Stale progress, result and cache updates | Application responsibility · failure scenarios | Check guards, teardown and ownership at the consumer boundary. These scenarios guide testing. |

## Where each app spends effort

| Consumer | Existing mechanism | Failure a developer must still prevent |
| --- | --- | --- |
| [TaxiVis](../../usecases/src/taxivis/analysis.ts) | `Latest`, two analyses and optional camera synchronization | A closed analysis updates the other pane or a restored camera creates a new history entry. |
| [Urbane](../../usecases/src/urbane/src/app-scenario.ts) | Separate `Latest` guards for spatial lookups and measurements | A proposal edit invalidates pending results while preserving the original site search. |
| [Pulse](../../usecases/src/pulse/heatmap.ts) | A pending bin per view and a shared DB queue | Too many intermediate heatmaps run, or a city switch changes the active schema during a query. |
| [Chronicles](../../usecases/src/chronicles/data.ts) | `Opening` and guarded reads | Rapid drill-downs create multiple DB instances or late lot shapes replace the current block. |
| [Shadows](../../usecases/src/shadows/src/ui.ts) | `Latest` and application scenario state | An old computation writes to the new scenario's cache or resets the progress display. |

These are failure cases to test. The presence of a guard is evidence the app handles a concern, and does not establish that the failure currently occurs.

## Use the existing guards first

**Current API example.** [Latest](../../autk-ui/src/coordination/latest.ts) invalidates a ticket and aborts its signal on the next start. Guard success, error and finalization. Give each independent panel its own instance.

```ts
import { Latest } from '@urban-toolkit/autk-ui'

export function loader<T>(
  read: (key: string, signal: AbortSignal) => Promise<T>,
  render: (value: T) => void,
  report: (cause: unknown) => void,
  busy: (active: boolean) => void
) {
  const latest = new Latest()
  return {
    async request(key: string) {
      const current = latest.start()
      busy(true)
      try {
        const result = await read(key, current.signal)
        if (current()) render(result)
      } catch (error) {
        if (current()) report(error)
      } finally {
        if (current()) busy(false)
      }
    },
    dispose() { latest.cancel(); busy(false) }
  }
}
```

Capture the key and all inputs before the first await. A fetch can observe the signal. [DB raw queries](../../autk-db/src/use-cases/raw-query/interfaces.ts) have no corresponding option, so obsolete work may still occupy the connection. `Opening` shares a single start and disposes a resource closed during startup. It has a different purpose from coalescing repeated bin requests.

## Proposed scheduling API

[Pulse's requester](../../usecases/src/pulse/heatmap.ts#L270) provides the reference behavior. Extract its policy only after checking it against another consumer with equally disposable intermediate requests.

```ts
interface Requests<K> {
  request(key: K): void
  dispose(): Promise<void>
}
declare function coalesceLatest<K, T>(options: {
  run(key: K, signal: AbortSignal): Promise<T>
  apply(value: T, key: K): void
  error(cause: unknown, key: K): void
  busy(active: boolean): void
}): Requests<K>

type Bin = Readonly<{ city: string; hour: number; revision: number }>
export function setup(options: Parameters<typeof coalesceLatest<Bin, number>>[0]) {
  const queue = coalesceLatest<Bin, number>(options)
  for (const hour of [9, 10, 11]) {
    queue.request({ city: 'nyc', hour, revision: 1 })
  }
  return queue
}
```

| Event | Executing | Pending | Allowed publication |
| --- | --- | --- | --- |
| 09 starts immediately | 09 | Empty | 09 while still current |
| 10 and 11 arrive before 09 settles | 09 | 11 | None from 09, including errors |
| 09 settles | 11 | Empty | 11 only |
| 11 succeeds | Idle | Empty | Apply 11 once and end busy state |

Replace the pending request on every new input. Compare sequence numbers even when the same key repeats. Signal cancellation to cooperative work but wait for settlement before starting its successor. Disposal invalidates callbacks immediately, drops pending work and resolves after active work settles. A queue should never discard writes, history commits or exports.

### DB ownership remains separate

A queue per city cannot protect the DB against the other city. A proposed `db.withWorkspace(name, async scope => ...)` would hold exclusive access from `setWorkspace` through filtered table creation, heatmap execution and raster readback. Make every competing schema-changing operation use the same connection coordinator. A wrapper around only one call site cannot enforce isolation. Restore the previous workspace in a finally block, reject nested acquisition, and ensure failed jobs release the queue. Document that this is scheduling, with no transaction rollback guarantee.

## URL state and controls

Group C added [camera](../archive/coordination/CAMERA-STATE.md) and [region](../archive/coordination/RING-STATE.md) codecs to the DOM-free UI entry. The [map adapter](../../usecases/src/shared/camera-param.ts) applies poses in a compatible workspace. See [selection restoration](../archive/coordination/SELECTION-RESTORATION.md) for replay during startup and navigation.

- Preserve six- and nine-number cameras and the current versioned format. Validate finite vectors, projection and nondegenerate poses before applying them. Drive history from completed user gestures and avoid republishing restoration events.
- Preserve [TaxiVis' closed query regions](../../usecases/src/taxivis/urlstate.ts), [Pulse's multiple rings](../../usecases/src/pulse/ui.ts) and [Shadows' five-decimal edits](../../usecases/src/shadows/src/ui.ts). Revalidate after rounding. A collapsed polygon must never silently become an unrestricted analytical query.
- Compare the [shared feedback helper](../../usecases/src/shared/ui.ts) with [DOM controls](../../autk-ui/src/dom.ts) for loading, error and retry behavior. Continue using built-in map tools where supported. Keep proposal and research-specific forms local.

## Separate scheduling and URL work for discussion

1. Add delayed promises to [guard tests](../../autk-ui/test/latest.test.ts) and [Pulse tests](../../usecases/test/pulse/urban-pulse-heatmap.test.ts). Include rejection, repeated keys, reentrant requests and disposal.
2. Compare executed query counts, final bin identity and busy transitions with the current requester. Introduce the DB coordinator in a separate pilot that deliberately interleaves two cities and injects a query failure.
3. Capture legacy URL fixtures from all five consumers. Test back/forward, invalid values, restored camera changes and [scenario edits](../../usecases/test/shadows/scenario-chips-and-camera.test.ts).
4. Promote only mechanisms that remove local logic without changing visible behavior. Verify disconnect and cancellation on teardown, and keep the base UI import usable in a headless process.
