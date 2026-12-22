# Component contracts

Use `@urban-toolkit/autk-ui/dom` with `@urban-toolkit/autk-ui/styles.css`. The application owns its data and decides what an action means. Layouts keep supplied elements mounted and leave child disposal to the caller. Call `dispose()` on controls and layouts that expose it. A binding on existing markup leaves that markup in place.

The fixture names below match the standalone browser suite. It renders these components without a map, database or GPU, runs axe at desktop and phone widths, and checks keyboard behavior, emulated touch input and layout bounds. Checked-in pixel references cover macOS Chromium. The application supplies meaningful labels, heading levels, content and focus destinations.

Keep actions visible in their usual place when they are temporarily unavailable. Use native `disabled` until their prerequisites are met. Reserve hiding for content that belongs to another mode or step, such as a building editor before a building is selected.

## Standard controls

Use the same public controls in every application. The DOM factories and static markup share the styles in `@urban-toolkit/autk-ui/styles.css`. A change to a standard control’s appearance belongs in this stylesheet. Application styles can place controls and size their containers.

| Control | Markup for an existing element |
| --- | --- |
| Button | `button.autk-btn` with optional `autk-btn-primary` or `autk-btn-danger` |
| Dropdown | `select.autk-select` |
| Text, numeric, date, time, or file input | `input.autk-input` inside a labeled `.autk-field` |
| Checkbox | `label.autk-checkbox` containing a native checkbox |
| Slider | A native range input inside `.autk-range`, `.autk-field`, or `.autk-control-row` |
| Numbered modes | `.autk-segmented` containing buttons with `.autk-step-badge`. Use `aria-current="step"` for a workflow or `aria-pressed` for a toggle. Both share the selected appearance. |

## Layout and structure

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `grid` | Equal or explicit column tracks with optional stacking. | Narrowing the host preserves the controls and their values. | workspace |
| `overlay` | Controls occupy edge slots above a full-size stage. | The stage remains interactive outside populated controls. | workspace |
| `contentSizes` | Remembers a shared width and individual view heights. A smaller viewport temporarily constrains the displayed size. | Save explicit pointer and keyboard adjustments. With a `sizeKey`, the preferred size survives reloads when browser storage is available. | workspace |
| `workspaceLayout` | The mobile inspector overlays the background by default. Pinned controls follow the inspector while the background keeps its size. Choose `dock` to resize the background. | A labeled placement selector moves the same content. The inspector toggle reports its state and uses a neutral keyboard focus ring. Resize by keyboard or pointer. | workspace |
| `gridLayout` | Named areas follow the first matching container rule. Titled regions reserve a heading above scrolling content. A collapsible region keeps a labeled toggle. A resizable region reserves space for its separator. | Children stay mounted. The separator exposes its axis and size. Drag or use arrow keys to resize, Home and End for limits, and Enter to cycle snap points. The toggle reports its expanded state and receives focus when the focused content collapses. Each template retains its preferences. | catalog |
| `floatingLayout` | A full-size stage sits under edge regions. Use `avoidOverlap` to reserve tracks or `compactHeader` to share the top row. | Empty regions pass pointer events to the stage. Closed drawers are inert. | floating |
| `panel` | Header wraps its title and toolbar above the body. Height bounds constrain the panel and overflow applies to the body. Direct child rows keep their full height as the body scrolls. | The title is an h2. The caller labels any custom toolbar. | catalog |
| `bar` | Fills a grid cell and wraps actions. Stays compact in a floating slot. | Preserves native child controls and accepts a group label. | floating |
| `toolbar` | Controls wrap by default. With `overflow: 'auto'`, lower priorities move into More options. | Native Tab order. Escape returns focus. Moved controls keep their identity. | catalog |
| `row` | Wraps horizontally or stacks below a supplied width. | Preserves child order. | fields |
| `stack` | Vertical group with optional explicit tracks. | One track per child. Keeps focusable descendants intact. | catalog |
| `split` | Two proportional panes become one column below the threshold. | Resizing keeps both panes mounted. | fields |
| `section` | Heading above content with an optional action. Set `data-sections="grouped"` on a drawer body to give sections and accordion items separate shaded backgrounds. | Set `headingLevel` to fit the containing document. | catalog |
| `field` | Label, native control, optional help and error. | Links the label and descriptions. Errors set aria-invalid and update a status region. | fields |
| `fieldGroup` | Bordered group with a visible legend. | Native fieldset and legend name related controls. | fields |
| `controlRow` | Leading content, control, optional readout and action. | Supply a labeled control. Each child keeps its own keyboard behavior. | fields |

## Actions and navigation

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

## Inputs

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

## Information and feedback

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

## Overlays

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `drawer` | Scrollable side panel. Adaptive drawers become bottom sheets on narrow portrait hosts. | Closed content is inert. Drag or use the arrow keys, Home and End on the separator. Tap or press Enter to cycle sheet heights. Scoped Escape can defer to an active tool. | layers |
| `modal` | Dialog above a backdrop. | Isolates background content, traps Tab and returns focus on close. | layers |
| `popover` | Anchored dialog flips near edges. Top-layer rendering is optional. | Trigger exposes expanded state. Outside press, Escape and loss of the anchor dismiss it by default. | layers |
| `tooltip` | Short noninteractive hint near a trigger. | Hover and focus show it. Escape dismisses it. Existing descriptions remain linked. | layers |

## Running the checks

From the repository root, build the package and install the test browsers once.

```sh
npm run build -w autk-ui
npm exec -- playwright install chromium --only-shell firefox webkit
npm run test:browser -w autk-ui
```

The tests run independently of the use-case suite. Chromium also exercises forced colors. Review the actual, expected and difference images in `.cache/ui-browser` before accepting a deliberate visual change. On macOS use `npm run test:visual -w autk-ui -- --update-snapshots=changed`, inspect the changed images and rerun the suite without the update flag. Browser automation complements manual checks with screen readers, real touch devices and zoom.

## Inspector compositions

| Component | Visual behavior | Interaction and accessibility | Fixture |
| --- | --- | --- | --- |
| `editSummary` | Switch between a compact value and a draft editor. | Begin initializes the draft. Apply can return false to keep editing. Cancel or Escape discards the draft and returns focus to Edit. Call refresh after external changes. | compositions |
| `editProperties` | A row per independent setting. | Each caption labels its native input. The application owns change handlers. | compositions |
| `navDetail` | An entry row opens one named destination. | Back or Escape restores the entry using navStack. | compositions |
| `navStack` | Shows the active view and a Back button labeled with the previous view. | Push preserves mounted controls. Back restores scroll and trigger focus. Escape acts on the innermost active view. The departing view’s optional `onBack` callback runs after focus returns. | compositions |
| `actionList` | A list of commands with optional trailing details. | Native buttons preserve Tab order, activation and disabled state. | compositions |
| `resultSummary` | One headline metric with optional supporting values and details. | The caller supplies formatted units and labels. Supporting values use a description list. | compositions |
| `resultComparison` | Two labeled values and their change. | Supply the formatted difference, including its sign and units, so color is optional. | compositions |

### Inspector sizing

`drawer()`, `bindDrawer()`, and the mobile workspace inspector fit the visible content by default. The body scrolls when the available space is insufficient. A manual height belongs to the current view. Width is shared across the side drawer. A smaller viewport can temporarily constrain either dimension.

Use `resizable: true` on a drawer to expose the handles. Drag, use arrow keys, or press Home or End. Double-click a handle or focus it and press Enter to reset that dimension. Explicit snap points and adaptive bottom sheets keep their snap behavior. Use `fitContent: false` to opt out of automatic fitting. Standalone panels and general grid tracks still accept `fitContent: true` when they should shrink to their contents.

The [sizing example](README.md#remember-inspector-sizes) shows how to identify distinct views and opt into storage. For application-managed persistence, `onResize` reports drawer edits and `restoreSize({ width, height })` applies preferences silently. On grid regions, use `onSizeChange`, `onSizeReset` and `restoreSize(pixels)`. Omit the size to return to the default.
