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

**`@urban-toolkit/autk-ui`** provides typed view state, shareable URLs and coordination without runtime dependencies. Its optional DOM entry adds responsive workspaces and accessible controls. The application decides which data to show and what each interaction means.

[Quick start](#quick-start) · [State](#view-state-and-coordination) · [Workspaces](#give-panels-a-responsive-workspace) · [Inspectors](#remember-inspector-sizes) · [Component contracts](#component-contracts)

## Installation

```bash
npm install @urban-toolkit/autk-ui
```

ESM, CommonJS, and browser-script builds are supported. The root entry (`@urban-toolkit/autk-ui`) has no DOM dependencies and type-checks in Node without DOM typings; DOM controls live under `@urban-toolkit/autk-ui/dom`.

## Quick start

In a browser, mount a segmented control and keep its value in the URL hash. The same setting can drive several controls. The stylesheet supplies their default appearance.

```ts
import '@urban-toolkit/autk-ui/styles.css';
import { bindUrl, choice, choices } from '@urban-toolkit/autk-ui';
import { segmented } from '@urban-toolkit/autk-ui/dom';

const view = choices({ mode: choice(['City', 'Local'], 'City') });
const unbind = bindUrl(view, { part: 'hash' });
const modes = segmented(view, 'mode', { label: 'Scope', text: value => value });
document.body.append(modes.element);
const off = view.onChange(next => console.log(next.mode));
console.log(view.value.mode);

function closeView() {
  off();
  unbind();
  modes.dispose();
  modes.element.remove();
}
```

## View state and coordination

### State API

| Member of `choices(fields)` | Purpose |
| --- | --- |
| `fields`, `value` | Inspect the codecs and current shallow-frozen snapshot. |
| `set(key, value, options?)` | Change one field. |
| `update(patch, options?)` | Apply several changes in one notification. |
| `onChange(listener)` | Receive `(next, previous, options)`. Returns an unsubscribe function. |
| `read(params)`, `restore(params)` | Preview or apply a complete snapshot from `URLSearchParams`. Missing fields revert to defaults. |
| `params(snapshot?)`, `same(a, b)` | Serialize a snapshot or compare two snapshots by their encoded values. |

Use `choices(fields, { edit })` to adjust a patch before `set` or `update` applies it. For example, switching scenarios can reset the frame. Restoring a complete link bypasses this hook.

### Field codecs

| API | Use |
| --- | --- |
| `choice(options, fallback)`, `list(choiceField, defaults)` | One allowed string or an ordered list of options. |
| `flag()` | Boolean. True becomes `1` and false omits the parameter. |
| `integer({ min, max, fallback })` | A bounded integer. Use `fallback: null` for an optional frame. |
| `decimal({ min, max, fallback })` | A finite number, optionally bounded or nullable. |
| `text({ fallback, maxLength })` | A string with an optional length limit. |
| `date({ fallback })` | A calendar date in `YYYY-MM-DD` form. |
| `interval({ min, max, fallback })` | An ordered numeric pair for a range. |
| `numbers(length, options)` | Fixed-length numeric values such as camera coordinates, with optional rounding and validation. |
| `optional(codec)`, `omitDefault(codec)` | Read an absent field as `null` or omit a field when it equals its default. |
| `custom(parse, format)` | Define an app-specific encoding, such as a list of durable parcel keys. |

A `Codec<T>` reads text or `null` with `parse` and returns text or `null` with `format`. Handle malformed input in custom parsers and return a valid default. State writes round-trip through the codec. Two values that encode identically trigger no change.

Use `linked` to publish a value to other views while excluding the source. For feature selection, pass session IDs from the same identified population. Resolve durable keys when loading a saved selection. Keep one `Latest` guard per independent operation. Use `Opening` to share an in-progress resource initialization.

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

## Layouts and panels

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

See the [component contracts](#component-contracts) for visual behavior, keyboard interaction, accessibility responsibilities and browser checks for each component.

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

Keep controls steady as their values change. Single selects reserve the width of the widest option, including compact selectors. Segments, toggles and tabs keep a consistent font weight when selected. Slider readouts reserve space for the formatted bounds and neighboring fractional steps. Use a consistent numeric format across the range. A custom formatter that returns a longer sentence for an intermediate value can still expand the control. The toolbar can wrap when its container gets narrower.

### Give panels a responsive workspace

A panel is one piece of content, such as a chart. The inspector is a region that can hold several panels. Place the same chart in a desktop side region and the mobile inspector to preserve its selection when the screen narrows.

Use `panel({ title: 'Trips', footer: 'Drag across hours to filter trips' })` for a short hint. Pass an existing element or layout as `footer` for a live readout or controls. The returned `footer` sits below the scrolling body and is `null` when omitted. An empty footer takes no space.

The header and footer share typography, insets and a minimum height that fits one standard button. Both wrap when needed. With the default tokens, one-line bars are 49 px tall with a mouse or 61 px with a coarse pointer and use 14 px text at weight 500. Use `.autk-panel-header` and `.autk-panel-footer` as direct children of `.autk-panel` in existing markup.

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

Use `bindGrid(host, options)` for elements already mounted as direct children. Its return value is still a cleanup function. Access the same controllers through `release.regions` and call `release()` to restore the original markup. See the [district inspector](#build-a-district-inspector) for an existing map stage and the [chart grid](../gallery/src/autk-ui/ui04.ts) for a new layout. Observe state changes through `onCollapsedChange`. The optional `onSizeChange` reports user and programmatic resizing in pixels. Passive reflow does not generate size events.

#### Sizing and interaction

- Give each interactive region an independent row or column and a flexible `fr` neighbor on that axis. Use one array entry per track. Headers can span columns. A region with `title` gets a heading outside its scrolling content. Use `label` for an accessible name without a visible heading.
- `minSize` and `maxSize` include the controls. They also apply to flexible neighbors on the interactive axis. When the requested minimums cannot fit, open panes shrink first, then the grid relaxes the neighbors' minimums. The original preferences return when space allows.
- Drag the separator or focus it and use the arrow keys. Home and End select the limits. Tap the separator or press Enter to cycle snap points. The fractions exclude fixed tracks, gaps and padding. The earlier template-level `snapPoints: { inspector: [...] }` form still works and takes precedence over the region's stops.
- For a custom handle, combine `sizeState()` with `bindResize()`. Pass a measured range with `available`, `min`, `max` and `value` in pixels to `state.bounds(range)` and `state.resize(pixels, range)`. A free resize keeps a pixel preference and a snapped resize tracks a fraction. The same helper drives grid regions and drawers. See [binding an existing separator](#bind-an-existing-separator).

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

The public stylesheet chooses sizes by the primary pointer. A narrow window with a mouse keeps the compact defaults. A tablet with a coarse primary pointer uses the larger defaults even in a wide layout.

| CSS property | Default | `(pointer: coarse)` |
| --- | ---: | ---: |
| `--autk-control-sm` | 28px | 44px |
| `--autk-control-md` | 32px | 44px |
| `--autk-control-lg` | 40px | 48px |

Standard buttons use the medium token for height and, with a coarse primary pointer, minimum width. This gives a short label such as “+” a 44 × 44 CSS pixel target by default. Collapsed grid tracks use the large token and update when the primary pointer changes. Other elements, including checkbox labels, have their own sizing rules. Override the tokens on a container to customize its controls.

### Bind an existing separator

For a standard layout, put the views in one resizable grid region as in [UI04](../gallery/src/autk-ui/ui04.ts). The grid creates a single separator for the entire region. Use a custom binding when another layout already supplies a handle and measures the available space. Here the application passes a function that returns the current limits and width in pixels. Call `sync()` after resizing the host and `dispose()` when removing the handle.

```ts
import { bindResize, sizeState } from '@urban-toolkit/autk-ui/dom'

export function attachSeparator(handle: HTMLElement,
  measure: () => { available: number; min: number; max: number; value: number },
  setWidth: (width: number) => void) {
  const state = sizeState({ initialSize: measure().value })
  const bounds = () => state.bounds(measure())
  const binding = bindResize(handle, {
    edge: 'left', label: 'Resize chart width', bounds,
    onResize(width) {
      state.resize(width, measure())
      setWidth(bounds().value)
    },
  })
  return {
    sync() {
      setWidth(bounds().value)
      binding.sync()
    },
    dispose: binding.dispose,
  }
}
```

### Bind existing controls

- `bindDrawer({ element, trigger, closeButton, escape: true })` returns `setOpen`, `isOpen` and `dispose`. The trigger reflects the open state, and the closed drawer is inert. Pass a predicate for `escape` to defer to an active tool. The listener handles Escape inside the drawer or on its trigger.
- `bindRange(view, key, { input, readout, label, min, max, step, format })` keeps a native slider and optional readout in sync with the accepted model value. Return a clamped value from the model's `edit` hook to enforce application limits.
- `bindSegmented({ entries, pick, state, subscribe })` binds existing button/value pairs to a selection. The application provides the action and a function returning the pressed, disabled and title state for each value.

- `bindField(view, key, { element, read, write })` connects a native input, text area, select or fieldset. The model codec validates the value. Use `commit: 'input'` for live preview. Field, range, segmented and tab bindings return an unsubscribe function.
- `bindOverlay({ element, anchor, topLayer: true })` gives custom content the same placement, dismissal and focus behavior used by standard overlays. The caller supplies accessible markup and wires its trigger to `toggle()`. Set `modal: true` to isolate the background and trap focus. Use `focus` and `dismiss` for finer control. Call `dispose()` to release listeners and observers.
- `bindModal(backdrop, { dialog, closeButton })` takes a labeled dialog. `bindPopover(element, { anchor, toggleOnClick: true })` connects a focusable popup to a trigger. Both return `setOpen`, `isOpen` and `dispose`. Set `placement` to a side and alignment such as `'right-start'`. The default placement flips near an edge. Set `topLayer: true` to escape a clipping ancestor on browsers with native popover support.

For custom controls, `navigationIndex` maps arrow keys, Home and End to indices. Call `trapFocus`, `bindDismissal` and `bindPosition` when a custom layer opens. Each returns a cleanup function to call on close. Use `positionAnchored` for one-time placement. The [district inspector](#build-a-district-inspector) uses keyboard navigation. The [ranked destination menu](../gallery/src/autk-ui/ui08.ts) delegates focus, dismissal and positioning to the library.

### Build a district inspector

For a single comparison, [UI07](../gallery/src/autk-ui/ui07.ts) uses `navDetail` with a table. A dashboard with persistent map tools can instead put a keyboard-accessible district list in a drawer. Pass a positioned, empty UI host and the map stage. The application supplies the counts and handles selection.

```ts
import * as layout from '@urban-toolkit/autk-ui/dom'

export function districtInspector(host: HTMLElement, stage: HTMLElement,
  rows: { code: string; count: number }[], select: (code: string) => void) {
  const open = layout.iconButton({ label: 'Open districts', icon: '☰', onClick: () => drawer.setOpen(true) })
  const tooltip = layout.tooltip({ anchor: open.element, text: 'Compare neighborhood counts by district' })
  const drawer = layout.drawer({ title: 'Manhattan', escape: true,
    onOpenChange(show) { if (!show) open.element.focus() },
  })
  const path = layout.breadcrumb([{ label: 'New York' }, { label: 'Manhattan' }])
  const tools = layout.bar({ items: [path.element, open.element] })
  const hint = layout.guideBar({ defaultText: 'Choose a district' })
  const actions = rows.map(({ code, count }) => layout.rowAction({
    label: code, detail: String(count), onClick() {
      select(code)
      hint.setHint(code + ' · ' + count + ' neighborhoods')
    },
  }))
  const districts = layout.list(actions, { label: 'Districts by code' })
  districts.element.onkeydown = event => {
    const index = actions.findIndex(action => action.element === event.target)
    if (index < 0) return
    const next = layout.navigationIndex(event.key, index, actions.length, 'vertical')
    if (next === undefined) return
    event.preventDefault()
    actions[next].element.focus()
  }
  const info = layout.keyValue([{ label: 'Districts', value: rows.length }])
  const sections = layout.accordion([
    { title: 'Neighborhood counts', content: districts, open: true },
    { title: 'Coverage', content: info },
  ])
  drawer.body.append(sections.element)
  host.append(tools.element, stage, hint.element)
  const release = layout.bindGrid(host, {
    regions: { tools: tools.element, map: stage, hint: hint.element },
    areas: ['tools', 'map', 'hint'], columns: ['1fr'], rows: ['auto', '1fr', 'auto'],
  })
  host.append(drawer.element)
  return () => {
    release()
    for (const item of [drawer, tools, hint, tooltip, open, ...actions]) item.dispose()
  }
}
```

### Position an existing command panel

The [destination picker](../gallery/src/autk-ui/ui08.ts) uses `dropdownButton` for a complete menu. For custom markup, choose one strategy below. Use `bindOverlay` to manage a panel with its trigger. Use the individual operations when the application owns the open and close lifecycle. Pass a labeled, focusable panel and return the cleanup function to its owner.

```ts
import { menu, bindOverlay, bindDismissal, bindPosition, positionAnchored, trapFocus } from '@urban-toolkit/autk-ui/dom'

export function mapCommands(panel: HTMLElement, anchor: HTMLButtonElement, fit: () => void) {
  const popup = bindOverlay({ element: panel, anchor, topLayer: true })
  const commands = menu({ label: 'Map', items: [
    { label: 'Fit selection', onClick() {
      popup.setOpen(false)
      fit()
    } },
  ] })
  panel.append(commands.element)
  anchor.addEventListener('click', popup.toggle)
  return () => {
    anchor.removeEventListener('click', popup.toggle)
    commands.dispose()
    commands.element.remove()
    popup.dispose()
  }
}

export function openPanel(panel: HTMLElement, anchor: HTMLButtonElement, follow: boolean) {
  panel.hidden = false
  const stop = follow ? bindPosition(panel, anchor) : undefined
  if (!follow) positionAnchored(panel, anchor)
  const restore = trapFocus(panel)
  const release = bindDismissal(panel, { anchor, dismiss: close })
  function close() {
    release()
    stop?.()
    panel.hidden = true
    restore()
  }
  return close
}
```

### Connect existing dialogs and popovers

Use `dropdownButton()` for a small set of commands such as applying a preset color. Use `modal()` for a focused comparison like the [pixel inspector](../gallery/src/autk-ui/ui05.ts). Use `popover()` for a short hint near a trigger. When you already have a labeled dialog or a focusable help panel, bind the same interactions to the existing markup. Call the returned function when removing them.

```ts
import { bindModal, bindPopover, dropdownButton, popover } from '@urban-toolkit/autk-ui/dom'

export function districtPresets(setColor: (value: string) => void) {
  return dropdownButton({ label: 'Presets', items: [
    { label: 'Blue', onClick: () => setColor('#6794d8') },
    { label: 'Amber', onClick: () => setColor('#d99326') },
  ] })
}

export function explainBand(anchor: HTMLButtonElement) {
  const hint = popover({ anchor, toggleOnClick: true, topLayer: true })
  hint.body.textContent = 'Leaves reflect near infrared light. Water absorbs it.'
  anchor.after(hint.element)
  return hint.dispose
}

export function connectHelp(backdrop: HTMLElement, dialog: HTMLElement, closeButton: HTMLButtonElement,
  help: HTMLElement, anchor: HTMLButtonElement, launch: HTMLButtonElement) {
  const details = bindModal(backdrop, { dialog, closeButton })
  const hint = bindPopover(help, { anchor, toggleOnClick: true, topLayer: true })
  const open = () => details.open()
  launch.addEventListener('click', open)
  return () => {
    launch.removeEventListener('click', open)
    hint.dispose()
    details.dispose()
  }
}
```

### Add a field survey to an existing form

Use the built-in controls for new fields. This example keeps an existing pair of condition buttons and a labeled notes area. Open Survey details to record who inspected the site and when. Closing the detail preserves the inputs. Call the returned cleanup function when removing the form.

```ts
import '@urban-toolkit/autk-ui/styles.css'
import { choice, choices, date, flag, list, text } from '@urban-toolkit/autk-ui'
import * as ui from '@urban-toolkit/autk-ui/dom'

export function survey(host: HTMLElement, good: HTMLButtonElement, damaged: HTMLButtonElement, notes: HTMLTextAreaElement) {
  const view = choices({
    condition: choice(['good', 'damaged'], 'good'),
    features: list(choice(['Sidewalk', 'Crossing', 'Curb'], 'Sidewalk'), []),
    notes: text(), inspector: text(), followUp: flag(),
    inspected: date({ fallback: new Date().toISOString().slice(0, 10) }),
  })
  const releaseButtons = ui.bindSegmented({
    entries: [{ button: good, value: 'good' }, { button: damaged, value: 'damaged' }],
    pick: value => view.set('condition', value),
    state: value => ({ pressed: view.value.condition === value }),
    subscribe: sync => view.onChange(sync),
  })
  const releaseNotes = ui.bindField(view, 'notes', {
    element: notes, read: () => notes.value, write: value => { notes.value = value },
  })
  const inspector = ui.textInput(view, 'inspector', { label: 'Inspector' })
  const day = ui.dateInput(view, 'inspected', { label: 'Inspection date' })
  const features = ui.multiSelect(view, 'features', { label: 'Inspected features' })
  const followUp = ui.checkbox(view, 'followUp', { label: 'Schedule another visit' })
  const details = ui.navDetail({
    label: 'Survey details', title: 'Inspection',
    content: ui.fieldGroup({ label: 'Site visit', fields: [
      ui.field({ label: 'Inspector', input: inspector.input }),
      ui.field({ label: 'Inspection date', input: day.input }),
      ui.field({ label: 'Inspected features', input: features.element }),
      followUp,
    ] }),
  })
  host.append(details.element)
  return {
    view,
    dispose() {
      releaseButtons()
      releaseNotes()
      for (const item of [details, inspector, day, features, followUp]) item.dispose()
      details.element.remove()
    },
  }
}
```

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

## Component contracts

Use `@urban-toolkit/autk-ui/dom` with `@urban-toolkit/autk-ui/styles.css`. The application owns its data and decides what an action means. Layouts keep supplied elements mounted and leave child disposal to the caller. Call `dispose()` on controls and layouts that expose it. A binding on existing markup leaves that markup in place.

The fixture names below match the standalone browser suite. It renders these components without a map, database or GPU, runs axe at desktop and phone widths, and checks keyboard behavior, emulated touch input and layout bounds. Checked-in pixel references cover macOS Chromium. The application supplies meaningful labels, heading levels, content and focus destinations.

Keep actions visible in their usual place when they are temporarily unavailable. Use native `disabled` until their prerequisites are met. Reserve hiding for content that belongs to another mode or step, such as a building editor before a building is selected.

### Standard controls

Use the same public controls in every application. The DOM factories and static markup share the styles in `@urban-toolkit/autk-ui/styles.css`. A change to a standard control’s appearance belongs in this stylesheet. Application styles can place controls and size their containers.

| Control | Markup for an existing element |
| --- | --- |
| Button | `button.autk-btn` with optional `autk-btn-primary` or `autk-btn-danger` |
| Dropdown | `select.autk-select` |
| Text, numeric, date, time, or file input | `input.autk-input` inside a labeled `.autk-field` |
| Checkbox | `label.autk-checkbox` containing a native checkbox |
| Slider | A native range input inside `.autk-range`, `.autk-field`, or `.autk-control-row` |
| Numbered modes | `.autk-segmented` containing buttons with `.autk-step-badge`. Use `aria-current="step"` for a workflow or `aria-pressed` for a toggle. Both share the selected appearance. |

### Layout and structure

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `grid` | Equal or explicit column tracks with optional stacking. | Narrowing the host preserves the controls and their values. | workspace |
| `overlay` | Controls occupy edge slots above a full-size stage. | The stage remains interactive outside populated controls. | workspace |
| `contentSizes` | Remembers a shared width and individual view heights. A smaller viewport temporarily constrains the displayed size. | Save explicit pointer and keyboard adjustments. With a `sizeKey`, the preferred size survives reloads when browser storage is available. | workspace |
| `workspaceLayout` | The mobile inspector overlays the background by default. Pinned controls follow the inspector while the background keeps its size. Choose `dock` to resize the background. | A labeled placement selector moves the same content. The inspector toggle reports its state and uses a neutral keyboard focus ring. Resize by keyboard or pointer. | workspace |
| `gridLayout` | Named areas follow the first matching container rule. Titled regions reserve a heading above scrolling content. A collapsible region keeps a labeled toggle. A resizable region reserves space for its separator. Without a title or collapse button, only a centered grip is visible. The full strip accepts dragging. | Children stay mounted. The separator exposes its axis and size. Drag or use arrow keys to resize, Home and End for limits, and Enter to cycle snap points. The toggle reports its expanded state and receives focus when the focused content collapses. Each template retains its preferences. | catalog |
| `floatingLayout` | A full-size stage sits under edge regions. Use `avoidOverlap` to reserve tracks or `compactHeader` to share the top row. | Empty regions pass pointer events to the stage. Closed drawers are inert. | floating |
| `panel` | The header and optional footer wrap above and below the body. Height bounds constrain the panel and overflow applies to the body. Direct child rows keep their full height as the body scrolls. | The title is an h2. The caller labels any custom toolbar. | catalog |
| `bar` | Fills a grid cell and wraps actions. Stays compact in a floating slot. | Preserves native child controls and accepts a group label. | floating |
| `toolbar` | Controls wrap by default. A direct `rangeSlider` keeps room for its native thumb even when it wraps onto its own line. With `overflow: 'auto'`, lower priorities move into More options. | Native Tab order. Escape returns focus. Moved controls keep their identity. | catalog |
| `row` | Wraps horizontally or stacks below a supplied width. | Preserves child order. | fields |
| `stack` | Vertical group with optional explicit tracks. | One track per child. Keeps focusable descendants intact. | catalog |
| `split` | Two proportional panes become one column below the threshold. | Resizing keeps both panes mounted. | fields |
| `section` | Heading above content with an optional action. Set `data-sections="grouped"` on a drawer body to give sections and accordion items separate shaded backgrounds. | Set `headingLevel` to fit the containing document. | catalog |
| `field` | Label, native control, optional help and error. | Links the label and descriptions. Errors set aria-invalid and update a status region. | fields |
| `fieldGroup` | Bordered group with a visible legend. | Native fieldset and legend name related controls. | fields |
| `controlRow` | Leading content, control, optional readout and action. | Supply a labeled control. Each child keeps its own keyboard behavior. | fields |

### Actions and navigation

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `button` | Text action with primary, focus and disabled styles. | Native button. Disabled buttons cannot activate. | catalog |
| `iconButton` | Compact icon with a visible focus indicator. | The supplied label names the action. The icon is decorative. | catalog |
| `buttonGroup` | Adjacent related actions. | Named group of independent native buttons. | catalog |
| `rowAction` | Full-width label with trailing detail. | One activation target includes both pieces of text. | catalog |
| `dropdownButton` | Anchored command menu above clipping ancestors. | Enter or vertical arrows open the menu. Escape returns focus to its trigger. | catalog |
| `menu` | Vertical commands with a highlighted focus target. | Up, Down, Home and End move focus and skip disabled commands. Enter activates. | catalog |
| `accordion` | Disclosure summaries expand in place. | Native details and summary. Exclusive groups keep at most one item open. | catalog |
| `breadcrumb` | Ordered path with separators. | Named navigation landmark. The last item identifies the current page. | catalog |
| `tabs` | One selected tab and one visible panel. | Left, Right, Home and End move selection and focus. Tab and panel IDs are linked. | catalog |

### Inputs

Inputs synchronize with the supplied `choices` field. Invalid edits revert on commit. Use a visible label or field group in addition to the accessible name when the purpose would otherwise be unclear.

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `textInput` | Single-line text. | Native editing with optional live updates and a length limit. | fields |
| `numberInput` | Numeric input with optional limits and step. | Native spinbutton. Empty input requires a nullable field. | fields |
| `dateInput` | Browser date control. | Uses the model's calendar date and native date validity. | fields |
| `colorInput` | Color swatch. | Native picker bound to a six-digit hex color. | fields |
| `checkbox` | Labeled check mark. | Space toggles the boolean field. | fields |
| `switch` | Sliding indicator with a native fallback in forced colors. | Also exported as `switchControl`. Space toggles its switch state. | fields |
| `radioGroup` | Labeled set of exclusive choices. | Native radio keys and a unique group name per instance. | fields |
| `select` | Single selection with an anchored, scrollable picker where supported. Other browsers use their system picker. | Native combobox bound to one choice. Escape dismisses the open picker before its containing panel. | fields |
| `multiSelect` | List of options. | Native listbox exposes all selected values. | fields |
| `segmented` | Adjacent buttons or an adaptive native selector. | Both presentations follow selection and disabled state. Focus follows the active control. | fields |
| `toggles` | Adjacent buttons with multiple active values. | Pressed states follow the list. Respects minimum selection. | fields |
| `rangeSlider` | Slider, visible caption and formatted readout. | Arrow keys edit the numeric field. The readout follows the accepted value. | fields |
| `rangeInterval` | Paired sliders with one range readout. | Named minimum and maximum controls cannot cross. | fields |

### Information and feedback

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `stat` | Label and prominent value, optionally toned. | Supply text that conveys meaning without color. | catalog |
| `kpiGrid` | Responsive metric tiles. Use `kpiGrid(tiles, { size: 'compact' })` for a single row of short metrics. Empty grids disappear. | Accepts existing stats or tile descriptions. Updates preserve the grid host. | catalog |
| `keyValue` | Aligned labels and values. | Native description list. | catalog |
| `list` | Stacked rows. | Native ordered or unordered list. Supplied controls remain mounted. | catalog |
| `table` | Tabular values in a scrollable container. | Caption and scoped column headers. The caller supplies row order. | catalog |
| `loadingOverlay` | Blocking visual cover with loading or failure text. | Polite live status. Reduced motion stops the spinner. The app controls background availability. | feedback |
| `progressBanner` | Floating progress with optional Cancel. | Polite live updates. The caller implements cancellation. | feedback |
| `errorToast` | Nonmodal error near the bottom edge. | Announces the error as an alert. Clear explicitly. | feedback |
| `guideBar` | Contextual hint over a stage. | Status text can return to its default instruction. | floating |
| `alert` | Inline message with semantic tone. | Errors interrupt via alert. Other messages use status. | catalog |
| `emptyState` | Title, optional hint and optional action. | Supply a meaningful next action when recovery is possible. | catalog |

### Overlays

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `drawer` | Scrollable side panel. Adaptive drawers become bottom sheets on narrow portrait hosts. | Closed content is inert. Drag or use the arrow keys, Home and End on the separator. Tap or press Enter to cycle sheet heights. Scoped Escape can defer to an active tool. | layers |
| `modal` | Dialog above a backdrop. | Isolates background content, traps Tab and returns focus on close. | layers |
| `popover` | Anchored dialog flips near edges. Top-layer rendering is optional. | Trigger exposes expanded state. Outside press, Escape and loss of the anchor dismiss it by default. | layers |
| `tooltip` | Short noninteractive hint near a trigger. | Hover and focus show it. Escape dismisses it. Existing descriptions remain linked. | layers |

### Running the checks

From the repository root, build the package and install the Playwright browsers once. Vitest Browser also uses local Chrome.

```sh
npm run build -w autk-ui
npm exec -- playwright install chromium --only-shell firefox webkit
npm run test:fast -- autk-ui/
npm run test:browser -- autk-ui/
```

Node checks the table against the public component exports. The browser records which factories each fixture actually calls. Each documented fixture must exercise the components assigned to it and pass accessibility checks at desktop and phone widths. Vitest Browser checks the behavior of individual controls using a real DOM.

Chromium, Firefox and WebKit verify that forced colors activate the native switch, Space changes its state and keyboard focus stays visible. Review the actual, expected and difference images in `.cache/ui-browser` before accepting a deliberate visual change. On macOS use `npm run test:visual -w autk-ui -- --update-snapshots=changed`, inspect the changed images and rerun the suite without the update flag. Browser automation complements manual checks with screen readers, real touch devices and zoom.

### Inspector compositions

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `editSummary` | Switch between a compact value and a draft editor. | Begin initializes the draft. Apply can return false to keep editing. Cancel or Escape discards the draft and returns focus to Edit. Call refresh after external changes. | compositions |
| `editProperties` | A row per independent setting. | Each caption labels its native input. The application owns change handlers. | compositions |
| `navDetail` | An entry row opens one named destination. | Back or Escape restores the entry using navStack. | compositions |
| `navStack` | Shows the active view and a Back button labeled with the previous view. | Push preserves mounted controls. Back restores scroll and trigger focus. Escape acts on the innermost active view. The departing view’s optional `onBack` callback runs after focus returns. | compositions |
| `actionList` | A list of commands with optional trailing details. | Native buttons preserve Tab order, activation and disabled state. | compositions |
| `resultSummary` | One headline metric with optional supporting values and details. | The caller supplies formatted units and labels. Supporting values use a description list. | compositions |
| `resultComparison` | Two labeled values and their change. | Supply the formatted difference, including its sign and units, so color is optional. | compositions |

#### Inspector sizing

`drawer()`, `bindDrawer()`, and the mobile workspace inspector fit the visible content by default. The body scrolls when the available space is insufficient. A manual height belongs to the current view. Width is shared across the side drawer. A smaller viewport can temporarily constrain either dimension.

Use `resizable: true` on a drawer to expose the handles. Drag, use arrow keys, or press Home or End. Double-click a handle or focus it and press Enter to reset that dimension. Explicit snap points and adaptive bottom sheets keep their snap behavior. Use `fitContent: false` to opt out of automatic fitting. Standalone panels and general grid tracks still accept `fitContent: true` when they should shrink to their contents.

The [sizing example](#remember-inspector-sizes) shows how to identify distinct views and opt into storage. For application-managed persistence, `onResize` reports drawer edits and `restoreSize({ width, height })` applies preferences silently. On grid regions, use `onSizeChange`, `onSizeReset` and `restoreSize(pixels)`. Omit the size to return to the default.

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
