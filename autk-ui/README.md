<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-ui</h1>

  <p><strong>View state, shareable URLs, linked views, async guards, and opt-in DOM controls for Autark apps.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-ui`** provides small, zero-dependency TypeScript utilities for typed view state (`choices`), URL/history synchronization (`bindUrl`), cross-view selection and hover linking (`linked`), async race guards (`Latest`, `Opening`), and optional DOM controls (`@urban-toolkit/autk-ui/dom`).

## Installation

```bash
npm install @urban-toolkit/autk-ui
```

ESM, CommonJS, and browser-script builds are supported. The root entry (`@urban-toolkit/autk-ui`) has no DOM dependencies and type-checks in Node without DOM typings; DOM controls live under `@urban-toolkit/autk-ui/dom`.

## Usage

Declare view settings once, sync them with the URL, bind button controls, link views, and guard slow async work:

```ts
import {
  bindUrl,
  choice,
  choices,
  flag,
  integer,
  linked,
  list,
  numbers,
} from '@urban-toolkit/autk-ui';
import { segmented, toggles } from '@urban-toolkit/autk-ui/dom';

// 1. Typed view state synced with the URL hash
const settings = choices({
  mode: choice(['2d', '3d'], '3d'),
  split: flag(),
  frame: integer({ min: 0, fallback: null }),
  layer: list(choice(['depth', 'risk'], 'depth'), ['depth']),
  point: numbers(2, { valid: ([lon, lat]) => Math.abs(lon) <= 180 && Math.abs(lat) <= 90, digits: 5 }),
});

const unbind = bindUrl(settings, { part: 'hash' });
const unwatch = settings.onChange((next) => draw(next));
settings.update({ point: [-74.008, 40.717], split: true }, { history: 'push' });

// 2. Opt-in DOM controls bound to the same state
const modeButtons = segmented(settings, 'mode', { label: 'Map mode', text: (m) => m.toUpperCase() });
const layerButtons = toggles(settings, 'layer', { label: 'Layers', text: (l) => l, minimum: 1 });

// 3. Cross-view selection without echo loops
const selection = linked<number[]>({ initial: [] });
const detachMap = selection.connect('map', (ids) => showMapSelection(ids));
const detachPlot = selection.connect('plot', (ids) => plot.setSelection(ids));

// Call this from the map's selection handler.
function selectFromMap(ids: number[]) {
  selection.publish(ids, 'map');
}

function closeViews() {
  detachMap();
  detachPlot();
  unwatch();
  unbind();
  modeButtons.dispose();
  layerButtons.dispose();
}
```

### Keep a search panel current

A search for A, then B, then A again can return in any order. Compare request tickets, since both A requests have the same text. This recipe works with any search backend. The application supplies the lookup, rendering, error and progress callbacks.

```ts
import { Latest, linked } from '@urban-toolkit/autk-ui';

const matches = linked<readonly string[]>({ initial: [] });
const reads = new Latest();
const detach = matches.connect('list', renderList);

async function search(term: string) {
  const current = reads.start();
  setBusy(true);
  try {
    const rows = await lookup(term, current.signal);
    if (current()) matches.publish(rows, 'search');
  } catch (error) {
    if (current()) showError(error);
  } finally {
    if (current()) setBusy(false);
  }
}

function closePanel() {
  // Remove the input listener that calls search when the panel closes.
  detach();
  reads.cancel();
  setBusy(false);
}
```

A list that connects later receives the last published rows. Starting a new read aborts the old signal. The ticket still protects the view if the backend ignores cancellation. Keep independent panels on separate guards. Capture immutable query inputs before awaiting and serialize accepted writes separately.

The [Node regression test](https://github.com/urban-toolkit/autark/blob/main/autk-ui/test/search-panel.node.mjs) also covers repeated disposal, explicit cancellation and a listener that starts a new read during delivery.

### Layouts & Panels (`@urban-toolkit/autk-ui/dom`)

Import `@urban-toolkit/autk-ui/styles.css` once for the default design. Use `@urban-toolkit/autk-ui/tokens.css` alone when supplying the entire stylesheet yourself. A component exposes its DOM node as `element`. Layouts accept either a component or a node. The application determines what an edit, command or selection means.

| Task | Public components |
| --- | --- |
| Arrange a workspace | `workspaceLayout`, `bindWorkspace` |
| Compose content | `stack`, `row`, `grid`, `overlay`, `panel`, `section` |
| Navigate | `tabs`, `breadcrumb`, `accordion`, `menu` |
| Run actions | `button`, `iconButton`, `buttonGroup`, `rowAction`, `toolbar`, `dropdownButton` |
| Edit fields | `field`, `fieldGroup`, `controlRow`, `textInput`, `numberInput`, `dateInput`, `colorInput`, `rangeSlider`, `rangeInterval` |
| Choose values | `select`, `multiSelect`, `checkbox`, `switchControl`, `radioGroup`, `segmented`, `toggles` |
| Explain a state | `tooltip`, `loadingOverlay`, `progressBanner`, `guideBar`, `errorToast`, `alert`, `emptyState` |
| Summarize values | `stat`, `kpiGrid`, `keyValue`, `list`, `table` |
| Open a layer | `drawer`, `modal`, `popover` |

See the [component contracts](./COMPONENTS.md) for visual behavior, keyboard interaction, accessibility responsibilities and browser checks for each component.

### Share one setting between controls

A researcher might use a wide radio group in an inspector and a compact selector in a toolbar. Both follow the same model. No synchronization callbacks or local CSS are required.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { choices, choice, flag } from '@urban-toolkit/autk-ui'
import * as ui from '@urban-toolkit/autk-ui/dom'

const view = choices({ mode: choice(['Before', 'After'], 'Before'), labels: flag() })
const mode = ui.radioGroup(view, 'mode', { label: 'Scenario' })
const compact = ui.select(view, 'mode', { label: 'Scenario' })
const labels = ui.switch(view, 'labels', { label: 'Show labels' })
const tools = ui.toolbar({ label: 'Map', items: [compact, labels] })
document.body.append(ui.stack([tools, mode]).element)
```

Call `dispose()` on the three controls when removing them. The named import `switchControl` is the same function as `ui.switch`. The root `list` codec stores choices. The DOM function `ui.list` displays items. Use `ui.table` for a small formatted summary with column headers and a caption. Analytical tables, brushing and sorting belong to the visualization layer.

### Give panels a responsive workspace

Use `workspaceLayout()` to build a page or `bindWorkspace(host, options)` to arrange existing elements. Give the host a definite height. Regions decide how much space to use. Panels supply the content and choose their destinations.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { workspaceLayout } from '@urban-toolkit/autk-ui/dom'

const host = document.getElementById('app')!
host.style.height = '80dvh'
const layout = workspaceLayout({
  title: 'Districts',
  panels: {
    map: { content: document.getElementById('map')!, desktop: 'background' },
    scale: { content: document.getElementById('scale')!, desktop: 'bottom', mobile: 'pinned' },
    chart: {
      content: document.getElementById('chart')!, label: 'Population',
      desktop: 'right', mobile: 'inspector',
      movable: { desktop: ['left', 'right'], mobile: ['pinned', 'inspector'] },
    },
  },
  desktop: {
    right: { behavior: 'dock', width: 400, resizable: true, collapsible: true },
    left: { behavior: 'overlay', width: 340 },
  },
  mobile: { below: 800 },
})
host.append(layout.element)
```

- **Desktop.** The background occupies the remaining area. Left, right, top and bottom regions can reserve space (`dock`, the default) or share a separate grid over the background (`overlay`). Empty regions release their space. Set `arrangement` to `stack`, `row` or `grid` to group several panels. A preexisting overlay can supply its own `mount` and manage its own interaction.
- **Mobile.** Below 961 CSS pixels by default, the background stays primary, bottom panels are pinned and other edge panels enter a collapsible inspector. Override a panel's `mobile` destination as needed. Pinned content scrolls past 32% of the workspace height. The inspector fits its content. Set `mobile.inspector.snapPoints` to `[0.4, 0.8]` for two fixed stops.
- **Mobile overlays.** The inspector opens over the background by default. Opening, resizing or collapsing it keeps the map viewport fixed. Pinned controls follow its top edge. The floating layout keeps controls in the exposed area. Use `mobile.background.minSize` to reserve space for them. For content that should resize with the inspector, set `mobile: { inspector: { behavior: 'dock' } }`.
- **Customization.** Set `movable: true` on a panel or `customizable: true` on the workspace for labeled placement menus. Restrict destinations with lists or lock a panel with `movable: false`. Programmatic moves are available by default. The original placement is always allowed.
- **Lifetime.** Use `layout.controller('chart')` for a stable handle to the chart's current region. Call `layout.dispose()` to release the bindings. The application still owns its maps, charts and controls.

```ts
const initial = layout.getState()
layout.move('chart', layout.mode === 'mobile' ? 'pinned' : 'left')
layout.restore(initial)
```

Snapshots contain independent desktop and mobile placements, collapse choices and user sizes. They can be serialized as JSON. The app chooses where to persist them. Restoration validates the panel IDs and destinations before changing the layout.

Use `row([a, b])` and `stack([a, b])` for groups, `grid({ children: [a, b], columns: 2 })` for a regular grid and `overlay({ content: map, topRight: tools })` for controls on a view. `split()` is a two-column grid convenience. `gridLayout()` and `floatingLayout()` remain available for named tracks and individual slots.

### Remember inspector sizes

A side drawer and a mobile workspace inspector grow with their content until they reach the available height. Resizing the width leaves automatic height intact. Resizing the height saves a preference for the current view. Double-click the handle or focus it and press Enter to return to the default.

```ts
import { drawer } from '@urban-toolkit/autk-ui/dom'

const inspector = drawer({
  title: 'District', open: true, resizable: true,
  sizeKey: 'districts.inspector.desktop',
})
inspector.body.innerHTML = `<p>Population density</p>
  <details id="weights"><summary>Weights</summary>
    <label>Population <input type="range" /></label>
  </details>`
document.body.append(inspector.element)
```

Open **Weights**, resize the drawer and close **Weights**. The summary fits again. Reopening **Weights** restores its preferred height. The same behavior applies to visible tab panels. Give custom views a stable `data-autk-view` value, or put the attribute on an element with an ID and toggle `hidden`. Use `contentKey` to supply a custom identity when these elements change. Avoid keys based on live values or individual data rows.

Preferences live with the binding. A unique `sizeKey` opts into local browser storage across reloads. Use separate names for each presentation, such as `mobile: { inspector: { sizeKey: 'districts.inspector.mobile' } }`. If storage is unavailable, resizing still works in memory. Applications with custom controls can reuse `contentSizes()` to bind a view to a restore callback and save explicit edits.

### Compose a responsive inspector

Use the public stylesheet for default control sizes, spacing and interaction states. Layout functions accept existing HTML elements and component objects with an `element` property. They leave child lifetimes with the caller.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { button, field, section, split, stack, toolbar } from '@urban-toolkit/autk-ui/dom'

const map = document.createElement('canvas')
const name = field({ label: 'Name', input: document.createElement('input') })
const save = button({
  label: 'Save',
  onClick: () => name.setError(name.input.value.trim() ? '' : 'Enter a name.'),
})
const actions = toolbar({ label: 'Editing', items: [save] })
const inspector = section({ title: 'District', content: stack([name, actions]) })
const layout = split({ children: [map, inspector], ratio: [3, 2], collapseBelow: 720 })
document.body.append(layout.element)
```

The split measures its container. It keeps children mounted as the panes stack. On teardown, call `layout.dispose()` to stop observing the container and `save.dispose()` to remove the button listener.

Use `row()` for wrapping groups and `controlRow()` for a leading label, control, optional value and trailing action. The equivalent classes are `.autk-row` and `.autk-control-row`. Use `.autk-section`, `.autk-field`, `.autk-fieldset` and `.autk-card` for static forms. Apply `.autk-table-theme` to a table's parent to opt into the shared typography and header colors.

Scope token overrides to one workspace. For example, the following rule makes standard inputs and buttons taller and increases the spacing between stacked items.

```css
.my-workspace {
  --autk-control-md: 38px;
  --autk-space-sm: 10px;
}
```

### Fit a workspace to its container

Use `gridLayout()` when the views share space. This example keeps the same map and inspector mounted. The app bar fills its row. On a phone the inspector starts collapsed, leaving room to explore the map.

```ts
import * as ui from '@urban-toolkit/autk-ui/dom'

function arrange(host: HTMLElement, map: HTMLElement, charts: HTMLElement) {
  const workspace = ui.gridLayout({
    areas: ['header header', 'map inspector'],
    columns: ['1fr', '320px'],
    rows: ['auto', '1fr'],
    regions: {
      header: ui.bar({ brand: { title: 'Districts' } }),
      map: { content: map, minSize: 280 },
      inspector: {
        content: charts, title: 'Details',
        resizable: true, collapsible: true, minSize: 180,
      },
    },
    responsive: [{
      below: 720,
      areas: ['header', 'map', 'inspector'],
      rows: ['auto', '3fr', '2fr'],
      regions: {
        map: { minSize: 120 },
        inspector: { initiallyCollapsed: true, snapPoints: [0.4, 0.8] },
      },
    }],
  })
  host.append(workspace.element)
  return workspace
}
```

Give the host a defined height. The first matching `below` or `heightBelow` rule wins. When a rule specifies both limits, both must match. The rule's `regions` override individual settings while retaining the content and callbacks. Each template remembers its own collapse state and open size. An omitted region stays mounted but hidden.

On selection the application can call `workspace.regions.inspector.expand()`. The controller also offers `collapse()`, `toggle()`, `isCollapsed()`, `getSize()` and `setSize(pixels)`. Expand a collapsed region before setting its size. Omitted regions ignore commands. The original `workspace.slots` remain available for mounting content. Call `workspace.dispose()` when finished.

Use `bindGrid(host, options)` for elements already mounted as direct children. Its return value is still a cleanup function. Access the same controllers through `release.regions` and call `release()` to restore the original markup. The [responsive inspector example](../gallery/src/autk-ui/responsive-inspector.ts) uses the built-in collapse control and opens the panel on district selection. Observe state changes through `onCollapsedChange`. The optional `onSizeChange` reports user and programmatic resizing in pixels. Passive reflow does not generate size events.

#### Sizing and interaction

- Give each interactive region an independent row or column and a flexible `fr` neighbor on that axis. Use one array entry per track. Headers can span columns. A region with `title` gets a heading outside its scrolling content. Use `label` for an accessible name without a visible heading.
- `minSize` and `maxSize` include the controls. They also apply to flexible neighbors on the interactive axis. When the requested minimums cannot fit, open panes shrink first, then the grid relaxes the neighbors' minimums. The original preferences return when space allows.
- Drag the separator or focus it and use the arrow keys. Home and End select the limits. Tap the separator or press Enter to cycle snap points. The fractions exclude fixed tracks, gaps and padding. The earlier template-level `snapPoints: { inspector: [...] }` form still works and takes precedence over the region's stops.
- For a custom handle, combine `sizeState()` with `bindResize()`. Pass a measured range with `available`, `min`, `max` and `value` in pixels to `state.bounds(range)` and `state.resize(pixels, range)`. A free resize keeps a pixel preference and a snapped resize tracks a fraction. The same helper drives grid regions and drawers. See [adaptive controls](../gallery/src/autk-ui/adaptive-controls.ts).

Use `floatingLayout()` when the map should fill the host behind the controls. Put the inspector and legend in separate regions so the legend can grow without a hard-coded bottom offset.

```ts
const workspace = ui.floatingLayout({
  stage: map,
  avoidOverlap: true,
  regions: { topCenter: tools, right: inspector, bottomRight: legend },
})
host.append(workspace.element)
```

For long content, set `maxHeight` in pixels and `overflow: 'auto'` on a panel or drawer. Dispose the workspace and its controls when the view is removed.

### Adapt controls without rebuilding a view

Panel headers wrap automatically. Opt into changes that affect interaction with `adaptive` or `overflow`. For example, a district explorer can keep the same scenario selection, toolbar actions and inspector while its host changes size.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { choice, choices } from '@urban-toolkit/autk-ui'
import * as ui from '@urban-toolkit/autk-ui/dom'

const view = choices({ mode: choice(['Existing', 'Proposed'], 'Existing') })
const inspector = ui.drawer({ title: 'District', adaptive: true, resizable: true })
const reset = ui.button({ label: 'Reset', onClick: () => view.set('mode', 'Existing') })
const open = ui.button({ label: 'Inspect', onClick: () => inspector.setOpen(true) })
const mode = ui.segmented(view, 'mode', { label: 'Scenario', text: String, adaptive: true })
const tools = ui.toolbar({
  label: 'District tools',
  overflow: 'auto',
  items: [{ control: mode, priority: 2 }, { control: open, priority: 1 }, reset],
})
const layout = ui.floatingLayout({
  fullViewport: true,
  avoidOverlap: true,
  regions: { topCenter: tools, right: inspector },
})
document.body.append(layout.element)
```

- A drawer uses its containing layout. In portrait below 680 px, drag or tap the handle to resize the bottom sheet. Arrow keys, Home, End and Enter also work. Customize the fractions with `adaptive: { below: 720, snapPoints: [0.25, 0.5, 0.8], initial: 0.5 }`. The layout reserves space for other regions. Use `resizable: true` for an adjustable side width.
- A toolbar moves lower-priority controls into More options first. Ties move from the end. Tab through the controls and press Escape to return to the trigger. Give the toolbar a bounded width.
- A single-choice group uses a native selector below 420 px. For a specific sizing reference, pass `adaptive: { container: host, below: 480 }`. Both presentations invoke the same actions.
- `compactHeader: true` shares a row between a short brand and navigation. Use `compactHeader: 'center'` for a centered caption with icon-sized edge controls. Both enable coordinated layout.

For existing markup, `bindResponsive()` reports the host size. `bindCompactSelection()` reads the direct buttons' pressed or current-step states. `bindOverflow()` accepts direct children with priorities. These functions return cleanup callbacks. `bindResize()` attaches pointer and keyboard resizing to a dedicated handle and returns `sync()` and `dispose()`. Dispose controls and layout bindings when removing the workspace.

### Touch-sized controls

Where touch is the primary input (`pointer: coarse`), the stylesheet raises the control sizes to at least 44 CSS pixels. Override `--autk-control-sm`, `--autk-control-md` and `--autk-control-lg` to choose other sizes.

### Bind existing controls

- `bindDrawer({ element, trigger, closeButton, escape: true })` returns `setOpen`, `isOpen` and `dispose`. The trigger reflects the open state, and the closed drawer is inert. Pass a predicate for `escape` to defer to an active tool. The listener handles Escape inside the drawer or on its trigger.
- `bindRange(view, key, { input, readout, label, min, max, step, format })` keeps a native slider and optional readout in sync with the accepted model value. Return a clamped value from the model's `edit` hook to enforce application limits.
- `bindSegmented({ entries, pick, state, subscribe })` binds existing button/value pairs to a selection. The application provides the action and a function returning the pressed, disabled and title state for each value.

- `bindField(view, key, { element, read, write })` connects a native input, text area, select or fieldset. The model codec validates the value. Use `commit: 'input'` for live preview. Field, range, segmented and tab bindings return an unsubscribe function.
- `bindOverlay({ element, anchor, topLayer: true })` gives custom content the same placement, dismissal and focus behavior used by standard overlays. The caller supplies accessible markup and wires its trigger to `toggle()`. Set `modal: true` to isolate the background and trap focus. Use `focus` and `dismiss` for finer control. Call `dispose()` to release listeners and observers.
- `bindModal(backdrop, { dialog, closeButton })` takes a labeled dialog. `bindPopover(element, { anchor, toggleOnClick: true })` connects a focusable popup to a trigger. Both return `setOpen`, `isOpen` and `dispose`. Set `placement` to a side and alignment such as `'right-start'`. The default placement flips near an edge. Set `topLayer: true` to escape a clipping ancestor on browsers with native popover support.

For custom controls, `navigationIndex` maps arrow keys, Home and End to indices. Call `trapFocus`, `bindDismissal` and `bindPosition` when a custom layer opens. Each returns a cleanup function to call on close. Use `positionAnchored` for one-time placement. The gallery includes [a standalone picker](https://autarkjs.org/gallery/src/autk-ui/custom-interaction.html) that combines these helpers.

### Keep a chart mounted across tab changes

Use `tabs()` to generate a tab list and empty panels. If your page already has buttons and chart hosts, `bindTabs()` connects them to the same keyboard, focus, visibility, and ARIA behavior. It preserves existing IDs and leaves each element in place. Put the buttons inside the tab list in the same order as the choices.

```html
<div id="views" class="autk-tablist">
  <button type="button" id="mapTab" class="autk-tab">Map</button>
  <button type="button" id="chartTab" class="autk-tab">Chart</button>
</div>
<div id="mapPanel" class="autk-tab-panel"><canvas></canvas></div>
<div id="chartPanel" class="autk-tab-panel" hidden></div>
```

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { choice, choices } from '@urban-toolkit/autk-ui'
import { bindTabs, rowAction } from '@urban-toolkit/autk-ui/dom'

const view = choices({ tab: choice(['map', 'chart'], 'map') })
const unbind = bindTabs(view, 'tab', {
  label: 'Views',
  tablist: document.getElementById('views')!,
  tab: key => ({
    button: document.querySelector<HTMLButtonElement>(`#${key}Tab`)!,
    panel: document.getElementById(`${key}Panel`)!,
  }),
})

const districts = rowAction({
  label: 'Show districts on map',
  detail: '12 selected',
  onClick: () => { view.set('tab', 'map') },
})
document.getElementById('chartPanel')!.append(districts.element)
```

Update `districts.detail.textContent` as the selection changes to keep the focused button mounted. Call `districts.dispose()` and `unbind()` when the view closes. The application chooses what each action does and when a newly visible plot needs to be measured.

Use `.autk-section[data-size="compact"]` to group closely related fields with a smaller gap while keeping the divider between sections.

For static HTML, `.autk-row` wraps controls and `data-align="between"` separates groups. Use `row(controls, { align: 'fill' })` or `.autk-row[data-align="fill"]` to distribute spare width among controls and stretch action buttons to the row height. On `.autk-tablist`, `data-align="fill"` gives each tab an equal share of the available width. Combine `.autk-row` with `.autk-panel-header` to wrap a toolbar. Use `.autk-note` for secondary text, `.autk-badge` for short status values (neutral by default, with `data-tone="accent"` or `"error"`), and `.autk-action-list` on a list containing row actions.

### Camera and polygon links

```ts
import { cameraParam, choices, ringParam, ringsParam, polygonsParam } from '@urban-toolkit/autk-ui'

const view = choices({
  cam: cameraParam(),
  area: ringParam({ digits: 5, geographic: true }),
  regions: ringsParam({ digits: 4 }),
  polygons: polygonsParam({ digits: 5, requireClosed: true }),
})
```

`cameraParam()` reads a `v1:` camera snapshot or comma-separated target and eye coordinates with an optional up vector. Six values expand to nine using the up vector `[0, 1, 0]`. Use a compatible workspace origin. Call `normalizeCameraPose` to validate a pose received outside the URL model.

A ring stores comma-separated coordinate pairs. The optional `separator: '/'` uses slash-separated pairs with compact decimals. Rings keep their existing closure unless `requireClosed` rejects open input. Semicolons separate independent rings in `ringsParam`. In `polygonsParam`, semicolons separate an exterior from its holes and pipes separate polygons.

Invalid camera and ring fields read as `null`. Invalid collections read as an empty array. Formatting rejects rings with zero area before or after rounding. An analytical app should reject a supplied invalid region before running a query and check topology against its own query engine.

### URL Compatibility Contract

- **History (`push` vs. `replace`)**: `bindUrl` defaults to `replace` so continuous updates (camera moves, sliders) do not flood browser history. Pass `{ history: 'push' }` on discrete actions so Back and Forward step through meaningful changes. Multiple updates in the same event-loop turn batch into one URL write (promoting to `push` if any update requested `push`).
- **Restore & normalization**: On bind and on `popstate` / `hashchange`, `bindUrl` restores all declared fields atomically with `{ source: 'url' }`. Missing or malformed parameters fall back to each codec's default without throwing, and the URL is normalized in place via `replaceState`.
- **Fragment (`hash`) coexistence**: Foreign parameters and the other URL part (`search` vs. `hash`) are preserved. Avoid `part: 'hash'` when an app relies on client-side hash routing or in-page anchor links that overwrite `location.hash` (use `part: 'search'` instead).

## Documentation

- [User Guide (`autk-ui`)](https://autarkjs.org/autk-ui/)
- [Examples Gallery](https://autarkjs.org/gallery/)
- [Demo Apps](https://autarkjs.org/demo-apps/)

## License and acknowledgements

Autark is licensed under the [MIT License](https://github.com/urban-toolkit/autark/blob/main/LICENSE). Copyright (c) 2026 Autark.
Third-party dependencies, datasets, imagery, and other third-party assets remain subject to their respective licenses and attribution requirements.

Autark is developed by a team of researchers from UFF, FGV, NYU, and UIC.

<p>
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uff.svg" alt="UFF" height="36">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/fgv.svg" alt="FGV" height="22">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/nyu.svg" alt="NYU" height="38">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uic.svg" alt="UIC" height="36">
</p>

Autark is part of [OSCUR](https://oscur.org/), the Open-Source Cyberinfrastructure for Urban Computing project, supported by the National Science Foundation under Awards [#2411221](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411221), [#2411222](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411222), and [#2411223](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411223), with additional support from CNPq and FAPERJ. Any opinions, findings, and conclusions or recommendations expressed in this material are those of the authors and do not necessarily reflect the views of the National Science Foundation or other funding agencies.

<a href="https://oscur.org/"><img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/oscur-logo-gray.png" alt="OSCUR: Open-Source Cyberinfrastructure for Urban Computing" width="220"></a>
