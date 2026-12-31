# Autark UI gallery coverage

December 31, 2026 · [Gallery review](GALLERY-REVIEW.md#autk-ui--12) · [Public guide](../autk-ui/README.md)

**UI06 is the one introduction to bound controls.** Change a taxi filter, narrow the panel and see the same selection in a different control. UI10 shows how to keep commands available when a toolbar runs out of space.

## Current scope

The [catalog](../gallery/catalog.ts) has 12 UI lessons built on 10 analyses. The former UI03 taxi query now runs within UI06. UI04 uses the native grid separator. UI06 keeps time sliders in a popover and moves Clear areas to the map header. UI07 and UI08 use native detail navigation and a dropdown button. Six guide recipes cover the remaining form controls and lower-level APIs.

| Scope | Public calls | Interpretation |
| --- | ---: | --- |
| Live lessons and shared UI helpers | 70 of 102 | Includes conditional code |
| Standalone examples in the code panels | 69 of 102 | The shared layout helper calls `split` only on live pages |
| Additional calls in the guide | 32 | Form inputs, custom interfaces and bindings for existing markup |
| Unrepresented across those sources | 0 | Options and user journeys require separate review |

Buttons, panels and choices models each appear in eight lessons. Five pages bind URL state. Only UI01 focuses on browser history.

## What each page teaches

| Lesson and source analysis | Behavior to try | Implementation |
| --- | --- | --- |
| [UI01](../gallery/src/autk-ui/ui01.ts) · MAP16 · **URL and history** | Change the band, pan, then use Back and reopen the link. | The band and palette add history entries. Camera and opacity changes update the current entry. |
| [UI02](../gallery/src/autk-ui/ui02.ts) · PLOT02 · **Linked selection** | Brush neighborhoods, reload at another width and clear the selection. | The saved brush uses stable neighborhood keys. Both views share the selection in the current session. |
| [UI03](../gallery/src/autk-ui/ui03.ts) · PLOT09 · **Docking and tabs** | Switch chart and move it below or beside the map without losing the brush. | The workspace moves one chart panel. Tabs keep both plots mounted. |
| [UI04](../gallery/src/autk-ui/ui04.ts) · PLOT09 · **Responsive grid** | Resize two visible charts together, then narrow and reopen the workspace. | The grid shows both charts at once, remembers their width and stacks them on narrow screens. A popover explains the measurements. |
| [UI05](../gallery/src/autk-ui/ui05.ts) · MAP16 · **Panel or modal** | Change the band in the inspector, then open all readings for the same sample. | The inspector edits a band directly. The modal compares all readings for the same pixel. |
| [UI06](../gallery/src/autk-ui/ui06.ts) · DB09 · **Bound controls** | Compare pickups and drop-offs, narrow the hours and switch to a smaller screen. Draw a directed flow and reverse it. | Trip-end buttons switch to a select on narrow screens. Area toggles stay visible. Open the time range to adjust pickup hours. |
| [UI07](../gallery/src/autk-ui/ui07.ts) · PLOT08 · **District summaries** | Click a district in the plot, then choose another district in Compare districts. | The summary shows district, count and median once. Its detail view provides a single table for comparison and selection. |
| [UI08](../gallery/src/autk-ui/ui08.ts) · PLOT11 · **Keyboard navigation** | Choose a ranked destination, dismiss the menu and return focus to the trigger. | A dropdown button provides keyboard navigation and dismissal. The plot header gives the trip count for the selected zone. |
| [UI09](../gallery/src/autk-ui/ui09.ts) · MAP01 · **Request feedback** | Simulate a slow or failed load, retry and check the same layer. | The two simulations expose loading and failure. A separate empty response also offers a retry. |
| [UI10](../gallery/src/autk-ui/ui10.ts) · MAP09 · **Toolbar adaptation** | Choose a layer in the compact toolbar, then widen it with the slider on the map. | Layer values survive the switch to a compact selector. Lower priority actions remain available in overflow. |
| [UI11](../gallery/src/autk-ui/ui11.ts) · MAP07 · **Map integration** | Switch legend owners and change the Berlin coloring. | The adapter from @urban-toolkit/autk/map-ui presents the same legend as the native map. |
| [UI12](../gallery/src/autk-ui/ui12.ts) · MAP04 · **Draft and result** | Apply a height, compare it with the baseline and reset the 3D preview. | The map changes only after a valid edit. The report compares the proposal with the baseline. |

## Where repetition matters

1. **UI03 and UI04** share PLOT09. UI03 moves a tabbed panel and preserves its brush. UI04 puts both charts in one resizable grid region. Its separator spans the stack and the grid remembers the preferred width. It uses `popover` for the measurement note.
2. **UI06 and UI10** respond to width. UI06 binds `segmented` and `select` to the same endpoint and keeps area selections in `toggles`. UI10 lets the library compact a selector and move actions into overflow.
3. **UI06 and UI09** use `Latest`. UI06 owns database startup with `Opening` and displays query progress with `progressBanner`. UI09 teaches recovery after a slow or failed map request.
4. **UI07 and UI08** let readers choose a geographic area. UI07 uses `navDetail` to move between the selected district and a comparison table. UI08 uses `dropdownButton` to choose a destination with the keyboard.
5. **UI01, UI02, UI04, UI06 and UI11** bind URL state. UI01 explains history. The other pages use it to recover a selection, camera, taxi study or map coloring.

## Features outside the 12 lessons

| Guide-only public calls | When to use them | Guide |
| --- | --- | --- |
| `radioGroup` | Link a group of radio buttons to a compact selector | [Shared controls](../autk-ui/README.md#share-one-setting-between-controls) |
| `field`, `fieldGroup`, `multiSelect`, `textInput`, `dateInput`, `date`, `checkbox`, `bindField`, `bindSegmented` | Collect survey answers and bind existing form controls | [Field survey](../autk-ui/README.md#add-a-field-survey-to-an-existing-form) |
| `bindResize`, `sizeState` | Connect an existing separator to application-defined bounds | [Custom separator](../autk-ui/README.md#bind-an-existing-separator) |
| `bindModal`, `bindPopover` | Reuse existing dialog and popup markup | [Dialogs and popovers](../autk-ui/README.md#connect-existing-dialogs-and-popovers) |
| `accordion`, `bar`, `bindGrid`, `breadcrumb`, `drawer`, `guideBar`, `iconButton`, `keyValue`, `dom.list`, `navigationIndex`, `rowAction`, `tooltip` | Build a dashboard with persistent tools and a district inspector | [District inspector](../autk-ui/README.md#build-a-district-inspector) |
| `bindDismissal`, `bindOverlay`, `bindPosition`, `menu`, `positionAnchored`, `trapFocus` | Control an existing command panel and its lifetime | [Command panel](../autk-ui/README.md#position-an-existing-command-panel) |

## Behaviors that call counts miss

- **UI06** starts with 4,465 Midtown pickups. Drop-offs give 4,474. A saved Midtown to Lower Manhattan flow gives 338 trips and 328 in reverse. The latest-result guard prevents stale updates. It does not stop a database operation already in progress.
- **UI07** compares MN06 with five neighborhoods and a median of 0.70 km² against MN64 with one neighborhood of 3.56 km². Keyboard selection returns to the summary.
- **UI08** exposes the selected destination when the menu reopens. Escape returns focus to its trigger.
- **UI09** handles an empty response in addition to the two visible simulations. A browser test supplies that response and checks recovery.
- **UI12** rejects an empty or negative height and restores the map when the reader resets the proposal.

## Call inventory

Each row lists calls in the live page and its UI helpers. An exclusive call occurs in only one lesson. The state codec `ui.list` and DOM component `dom.list` are distinct.

| Page | Exclusive calls | Shared calls |
| --- | --- | --- |
| UI01 | — | `floatingLayout`, `panel`, `rangeSlider`, `segmented`, `select`, `toolbar`, `bindUrl`, `cameraParam`, `choice`, `choices`, `decimal`, `normalizeCameraPose`, `omitDefault` |
| UI02 | `custom`, `linked`, `numbers` | `button`, `split`, `stack`, `bindUrl`, `cameraParam`, `choices`, `flag`, `normalizeCameraPose` |
| UI03 | `bindWorkspace`, `tabs` | `bindResponsive`, `button`, `grid`, `choice`, `choices` |
| UI04 | `contentSizes`, `gridLayout` | `button`, `panel`, `popover`, `stack`, `bindUrl`, `cameraParam`, `choices`, `normalizeCameraPose` |
| UI05 | `actionList`, `bindDrawer`, `modal` | `button`, `floatingLayout`, `panel`, `table`, `toolbar` |
| UI06 | `progressBanner`, `rangeInterval`, `toggles`, `Opening`, `interval`, `ui.list`, `polygonsParam`, `ringParam`, `ringsParam` | `bindResponsive`, `button`, `panel`, `popover`, `row`, `segmented`, `select`, `split`, `stack`, `Latest`, `bindUrl`, `choice`, `choices`, `text` |
| UI07 | `kpiGrid`, `navDetail`, `stat` | `button`, `panel`, `split`, `stack`, `table` |
| UI08 | `dropdownButton` | `floatingLayout`, `grid`, `panel`, `split`, `stack`, `toolbar` |
| UI09 | `alert`, `buttonGroup`, `emptyState`, `errorToast`, `loadingOverlay` | `button`, `row`, `Latest` |
| UI10 | `bindCompactSelection`, `bindOverflow`, `bindRange`, `colorInput`, `controlRow`, `switchControl`, `integer` | `bindResponsive`, `button`, `floatingLayout`, `panel`, `rangeSlider`, `row`, `segmented`, `stack`, `choice`, `choices`, `flag`, `text` |
| UI11 | `bindTabs`, `overlay`, `workspaceLayout` | `panel`, `row`, `select`, `stack`, `bindUrl`, `choice`, `choices`, `omitDefault` |
| UI12 | `editProperties`, `editSummary`, `navStack`, `numberInput`, `resultComparison`, `resultSummary`, `section`, `optional` | `split`, `stack`, `choices`, `decimal` |

## Evidence and limits

This snapshot compares runtime exports of `@urban-toolkit/autk-ui` and `@urban-toolkit/autk-ui/dom` with TypeScript calls and constructor expressions resolved by symbol origin. It follows local UI helpers and the shared camera adapter. It counts `switch` and `switchControl` once and excludes types, CSS, instance methods, options, library internals and the separate map adapter.

The [source contract](../gallery/test/vitest/node/integration/ui-examples.test.ts) checks standalone examples, the shared layout helper and six guide recipes. The [interaction tests](../gallery/test/playwright/e2e/workspace.spec.ts) check user-visible results. The [migration table](../gallery/previous-pages.ts) keeps earlier U codes and named pages. [Redirects](../gallery/redirects.ts) recognize saved camera, brush, taxi and legend parameters. An unmarked, reused numeric URL follows the current catalog. UI13 and UI14 now lead to UI12 unless a Berlin coloring identifies a saved legend.
