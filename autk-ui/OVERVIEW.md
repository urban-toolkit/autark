# autk-ui at a glance

`@urban-toolkit/autk-ui` coordinates interactive views in an Autark app. A user can brush a plot, see the corresponding features highlighted on a map, and share a link that restores the view. The app decides which interactions to save.

```sh
npm install @urban-toolkit/autk-ui
```

## How responsibilities are split

| Responsibility | API | What it does |
| --- | --- | --- |
| View state | `choices`, field codecs | Defines typed settings, defaults, and how values appear in links. |
| Browser navigation | `bindUrl` | Restores settings from a URL and keeps browser history in sync. |
| Linked views | `linked` | Shares a value, such as selected feature IDs, across views. |
| Async work | `Latest`, `Opening` | Guards against stale results and manages resources that take time to open. |
| Presentation | `@urban-toolkit/autk-ui/dom` | Provides optional layouts, panels, controls, and feedback. |

The first four APIs come from `@urban-toolkit/autk-ui`. The package has no runtime dependencies. State and linking work without a DOM. URL binding uses browser navigation APIs by default and accepts a `UrlBrowser` adapter for testing.

The **application owns the FeatureCollection** and passes it to the map and plot. When both use the same feature order, the positional ID `0` identifies the first feature in both views. The UI can share those IDs directly. If a view builds a reordered subset, the app must translate its local positions before publishing.

### How layouts, slots, and panels fit together

| Concept | Role | Example |
| --- | --- | --- |
| Layout | Arranges the workspace and exposes named places for content. | `floatingLayout()` positions overlays around a full-size stage. `gridLayout()` divides the workspace into named areas. |
| Slot | A DOM element where the app mounts content. The layout determines the slot's position. | Append a toolbar to `layout.slots.topLeft` or a chart to `grid.slots.scatter`. |
| Panel | A container that groups content under an optional heading. Its `body` holds the app's content. | Append a chart to `panel.body`, then append `panel.element` to a layout slot. A panel can also mount directly in the app's own HTML. |

A slot can hold a canvas, a chart, a panel, or another DOM element. For example, a dashboard can mount the map in one grid slot and a panel containing a chart in another. See [the DOM workspace examples](#4-compose-a-workspace-with-the-dom-api) for placement diagrams and code.

### Prefer built-in map controls

Use the controls supplied by `autk-map` when they support the required interaction. The map can provide its layer menu, legend, and named-selection tools through `showUi`. Use `autk-ui` to position the map, arrange the surrounding views, and provide application-specific controls such as dataset selection and query filters. Keep a custom map control only when the built-in control cannot preserve the app's interaction. [autk-map reference](../autk-map/REFERENCE.md)

### Visual design and CSS

The default design uses compact controls, light surfaces, and translucent floating panels. The package exposes two CSS entry points.

| Import | Includes |
| --- | --- |
| `@urban-toolkit/autk-ui/styles.css` | The design tokens and component styles for layouts, panels, overlays, controls, and feedback. |
| `@urban-toolkit/autk-ui/tokens.css` | CSS custom properties for typography, colors, surfaces, borders, corner radii, shadows, and motion. Import this alone to use the same values in your own styles. |

To customize the theme, load your CSS after `styles.css` and override `--autk-*` variables on the app container. For example, this changes the accent and control radius inside one workspace.

```css
.analysis-workspace {
  --autk-accent: #0f766e;
  --autk-accent-hover: #115e59;
  --autk-accent-soft: rgba(15, 118, 110, 0.10);
  --autk-radius-control: 8px;
}
```

Every exported DOM control has a rule in `styles.css`. Some controls share base rules and retain browser-rendered details.

| Controls | Package styling |
| --- | --- |
| `segmented`, `toggles`, `tabs` | Group layout, typography, and selected and hover states. |
| `button`, `iconButton`, `buttonGroup` | Shared button appearance and interaction states. The group adds spacing and alignment. |
| `select`, `multiSelect`, `numberInput`, `textInput`, `dateInput` | Shared field borders, padding, typography, and surfaces. Menus, date pickers, and number steppers use the browser's native UI. |
| `checkbox`, `rangeSlider`, `rangeInterval` | Layout and accent color around native checkbox and slider widgets. |

App-specific controls and content you append to a slot can use the same tokens in their own CSS. The source files list the available [design tokens](src/tokens.css) and [component styles](src/styles.css).

## 1. Define a shareable view

Each field name doubles as a URL parameter. A codec defines how to read and write that field. TypeScript infers the snapshot type from the codecs.

```ts
import { bindUrl, choice, choices, flag, integer } from '@urban-toolkit/autk-ui';

const view = choices({
  mode: choice(['2d', '3d'], '2d'),
  split: flag(),
  frame: integer({ min: 0, fallback: null }),
});

const unbind = bindUrl(view, { part: 'hash' });
console.log(view.value); // Initial snapshot, including any restored fields
const unsubscribe = view.onChange((next, previous) => {
  if (next.mode !== previous.mode) console.log('Map mode', next.mode);
});

view.update({ mode: '3d', split: true }, { history: 'push' });
```

Starting with an empty hash, the update produces `#mode=3d&split=1`. Binding restores the URL immediately. Render once from `view.value` after binding, then use `onChange` for later edits. Call `unsubscribe()` and `unbind()` when the view closes.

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
| `custom(parse, format)` | Define an app-specific encoding, such as a list of positional feature IDs. |

A `Codec<T>` reads text or `null` with `parse` and returns text or `null` with `format`. Handle malformed input in custom parsers and return a valid default. State writes round-trip through the codec. Two values that encode identically trigger no change.

### Browser history

`bindUrl(view)` uses the query string and `replace` by default. Use `replace` for frequent camera updates and `push` for actions users should be able to undo with Back. Writes in the same turn are batched. A requested `push` takes precedence. Back and Forward restore fields together with `options.source === 'url'`.

## 2. Link a plot and a map

With an existing map and plot displaying the same collection, connect each view once. Publish from the view where the interaction occurred.

```ts
import { linked } from '@urban-toolkit/autk-ui';

const selected = linked<number[]>({ initial: [] });
const offMap = selected.connect('map', ids => map.setSelection('neighborhoods', ids));
const offPlot = selected.connect('plot', ids => plot.setSelection(ids));

selected.publish([0, 3], 'plot'); // The plot already shows this selection.
selected.publish([]);             // A Clear button updates both views.
```

A new connection receives `selected.value` immediately unless you pass `{ replay: false }`. Publishing skips the named source and ignores synchronous echoes. Call `offMap()` and `offPlot()` on teardown. Use a separate channel for hover so pointer movement leaves the selection intact.

**Saving a brush.** The [linked map and plot](../gallery/src/autk-ui/linked-map-plot.ts) publish IDs during the drag and write history when the drag ends. The gallery saves two independent values.

- `brushed` holds positional feature IDs. An empty array means a rectangle selected no features. A null value means the brush was cleared.
- `box` holds normalized coordinates so the plot can redraw the rectangle at a different size.

The [brush helpers](../gallery/src/autk-ui/brush-state.ts) handle this encoding. On replay, the plot receives both the extent and the saved selection, so resizing the plot preserves feature membership.

## 3. Guard asynchronous work

Use `Latest` when a newer request supersedes an earlier one. This example assumes the app supplies `readSample` and `showSample`.

```ts
import { Latest } from '@urban-toolkit/autk-ui';

const samples = new Latest();
async function inspect(id: number) {
  const current = samples.start();
  try {
    const value = await readSample(id, current.signal);
    if (current()) showSample(value);
  } catch (error) {
    if (current()) throw error;
  }
}
```

Starting another request or calling `samples.cancel()` aborts the previous signal. Check `current()` before updating the screen even when the underlying work cannot stop. See [Shadow Profiler](../usecases/src/shadows/ui.ts).

Use `new Opening<T>(dispose)` for a resource such as a second map. Concurrent calls to `open(start, ready)` share one initialization. If the user calls `close()` while it loads, the guard disposes of the result when it arrives and the canceled open resolves to `null`.

## 4. Compose a workspace with the DOM API

Import `@urban-toolkit/autk-ui/styles.css` once for component styles and design tokens. Import `@urban-toolkit/autk-ui/tokens.css` alone when the app supplies its own component styles.

Components expose an `element` to mount and a `dispose()` method. Layouts fill a sized host by default. Pass `{ fullViewport: true }` for a workspace that fills the viewport.

### Floating layout for a full-size map

Use `floatingLayout()` when the map fills the workspace and controls sit above it. The canvas goes in `workspace.stage`. To place an overlay, append its DOM element to the slot that matches its position. For an autk-ui component, append the component's `element`.

```text
┌─────────────────────────────────────────────────────────┐
│ topLeft                topCenter               topRight │
│                                                         │
│               stage fills the workspace                 │
│                                                         │
│ bottomLeft            bottomCenter          bottomRight │
└─────────────────────────────────────────────────────────┘
```

In this example, the toolbar sits at the upper left, a hint sits at the top center, and the legend sits at the lower right.

```ts
import { floatingLayout } from '@urban-toolkit/autk-ui/dom';

function mountMapWorkspace(
  canvas: HTMLCanvasElement,
  toolbar: HTMLElement,
  hint: HTMLElement,
  legend: HTMLElement,
) {
  const workspace = floatingLayout({ fullViewport: true });
  workspace.stage.append(canvas);
  workspace.slots.topLeft.append(toolbar);
  workspace.slots.topCenter.append(hint);
  workspace.slots.bottomRight.append(legend);
  document.body.append(workspace.element);
  return workspace;
}
```

To move an overlay, append the same element to another slot. For example, `workspace.slots.topRight.append(toolbar)` moves the toolbar from the upper left to the upper right. You can append several elements to one slot. If the map already draws a legend at the lower right, reserve room above it with `bottomRightOffsetPx` or `workspace.setBottomRightOffset(px)`.

### Grid layout for a map and charts

Use `gridLayout()` when each view needs a dedicated pane. Define the positions in `areas`. Each string describes one row from top to bottom, and each space-separated name describes one cell from left to right. The layout creates one slot per unique name. Append content to `grid.slots[name]`, or use the equivalent dot notation such as `grid.slots.scatter`.

```text
areas: ['map scatter', 'map histogram']

          column 1      column 2
        ┌────────────┬─────────────┐
row 1   │            │ scatter     │
        │ map        ├─────────────┤
row 2   │            │ histogram   │
        └────────────┴─────────────┘
```

Repeating `map` in column 1 makes its slot span both rows. Repeating an area name across adjacent columns makes it span those columns. The cells for an area must form a rectangle, and every row must have the same number of cells. Use `.` for an empty cell.

```ts
import { gridLayout } from '@urban-toolkit/autk-ui/dom';

function mountDashboard(mapPane: HTMLElement, scatter: HTMLElement, histogram: HTMLElement) {
  const grid = gridLayout({
    areas: ['map scatter', 'map histogram'],
    slots: ['map', 'scatter', 'histogram'],
    columns: '3fr 2fr',
    rows: '1fr 1fr',
    gapPx: 12,
    fullViewport: true,
  });
  grid.slots.map.append(mapPane);
  grid.slots.scatter.append(scatter);
  grid.slots.histogram.append(histogram);
  document.body.append(grid.element);
  return grid;
}
```

The first `columns` value sizes the map column and the second sizes the chart column. The two equal `rows` values give the charts the same height. To place the histogram above the scatterplot, swap their names in `areas` and keep the same append calls.

The optional `slots` list gives TypeScript exact slot names for autocomplete. For an embedded workspace, omit `fullViewport` and append the layout to a host with an explicit height. Both examples return the layout so the caller can call `dispose()` when closing the workspace.

### Place the workspace title on the primary pane

For grid workspaces with a primary map, use a compact brand bar over the map's upper-left corner. Set `brand: { area: 'map', element: titleBar }` in the grid example above. The `titleBar` can be a semantic heading inside a header styled with `autk-bar`, or the element returned by `bar({ brand: { title, logoSrc } })`. The brand follows the named pane when the grid rearranges at narrow widths and makes room for the Autark map menu when present. Put dataset selectors and other workspace controls in the pane's own toolbar. [TaxiVis workspace](../usecases/src/taxivis/workspace.ts)

### Bind controls to view state

State-bound controls take `(view, fieldName, options)`. They read the initial value, write user edits, and stay in sync with URL restores. Give every control a descriptive `label`. For native select and input controls, provide a visible label in the surrounding UI as well.

| Control | Field | Use |
| --- | --- | --- |
| `segmented` | `choice(...)` | Switch a setting while keeping the same content visible. |
| `tabs` | `choice(...)` | Switch content panes. Append each pane to `panels[option]`. |
| `select` | `choice(...)` | Pick one value from a compact menu. |
| `toggles`, `multiSelect` | `list(choice(...))` | Choose several options using buttons or a native list. Set a minimum on the codec to enforce it in restored links as well as the control. |
| `checkbox` | `flag()` or a boolean codec | Enable a single setting, such as road visibility. |
| `rangeSlider` | Numeric codec | Scrub through a value, such as an animation frame. |
| `numberInput` | `integer(...)` or `decimal(...)` | Enter a precise value. Clearing the field commits `null` when the codec accepts it. |
| `textInput` | `text(...)` | Edit a short string, such as an indicator label. |
| `dateInput` | `date(...)` | Choose a calendar date without time zone conversion. |
| `rangeInterval` | `interval(...)` | Set ordered lower and upper limits. A slider stops at the other endpoint. |

Match numeric control bounds and steps to the field codec. Sliders commit on `input` by default. Number, text, and date controls commit on `change` and restore the saved value when an edit is invalid. Set `commit: 'change'` on a slider to defer updates until the edit is committed. Set `history: 'push'` when each commit should create a Back step.

### Combine a bound control and an action

This example uses `view` from section 1, `selected` from section 2, and an existing map canvas. The select writes the view mode. The action button invokes a callback without needing a field.

```ts
import '@urban-toolkit/autk-ui/styles.css';
import { bar, buttonGroup, floatingLayout, select } from '@urban-toolkit/autk-ui/dom';

const layout = floatingLayout({ fullViewport: true });
const toolbar = bar();
const mode = select(view, 'mode', { label: 'Map mode', text: value => value.toUpperCase(), history: 'push' });
const label = document.createElement('label');
label.append('Map mode ', mode.element);

const actions = buttonGroup({
  label: 'Map actions',
  buttons: [
    { label: 'Clear selection', onClick: () => selected.publish([]) },
    { label: 'Reset camera', icon: 'home', onClick: () => map.fitBounds() },
  ],
});

toolbar.append(label);
toolbar.addSeparator();
toolbar.append(actions.element);
layout.slots.topLeft.append(toolbar.element);
layout.stage.append(canvas);
document.body.append(layout.element);
```

Use `button(options)` for a single text action and `iconButton(options)` for a compact action with an accessible label. An icon can be a built-in name, glyph, or app-provided markup.

### Show selection details and feedback

```ts
import { drawer, kpiGrid } from '@urban-toolkit/autk-ui/dom';

const inspector = drawer({ title: 'Neighborhoods', bottomClearancePx: 120 });
const metrics = kpiGrid();
inspector.body.append(metrics.element);
layout.element.append(inspector.element);

const offInspector = selected.connect('inspector', ids => {
  metrics.render([{ label: 'Selected', value: String(ids.length) }]);
  inspector.setOpen(ids.length > 0);
});
```

| Component | Use |
| --- | --- |
| `bar`, `panel`, `drawer` | Group toolbar actions, show persistent content, or slide in an inspector. |
| `modal`, `popover` | Request a decision in a dialog or place options next to their trigger. Modals manage focus. Both handle Escape by default. |
| `kpiGrid` | Render compact summaries with `render(tiles)`. |
| `loadingOverlay`, `progressBanner` | Report startup or ongoing work. The app owns cancellation and banner visibility. |
| `guideBar`, `errorToast` | Show contextual instructions or announce errors. |

### Dispose the workspace

Disconnect the inspector with `offInspector()`. Dispose its metrics, drawer, select, and action group before disposing of the toolbar and layout. Controls release listeners on disposal, and the layout removes its DOM subtree. The app also owns cleanup of map and plot instances and URL bindings.

For complete examples, see the [URL-driven map](../gallery/src/autk-ui/url-state-map.ts), [grid workspace](../gallery/src/autk-ui/grid-workspace.ts), [map inspector](../gallery/src/autk-ui/map-drawer-chrome.ts), [modal and popover](../gallery/src/autk-ui/modal-popover.ts), and [Shadow Profiler date input](../usecases/src/shadows/ui.ts). The [root exports](src/index.ts) and [DOM exports](src/dom.ts) list the public functions and types.
