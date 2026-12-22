# How much of a visual analytics interface belongs in autk-ui?

[Workspace review](../../next/06-WORKSPACE-UI.md) · [Public UI API](../../../autk-ui/README.md) · [Module boundaries](../analytical-workflows/MODULE-INTEROPERABILITY.md)

**Baseline at `933cc11c`.** The counts, line references, and observations below predate the [Pulse](../../next/06-WORKSPACE-UI.md#pulse-pilot) and [Urbane](../../next/06-WORKSPACE-UI.md#urbane-pilot) pilots.

**Recommendation for discussion.** Keep the existing state and DOM entry points. Make common interactions work equally well when the library creates the elements and when an application already has a layout. Start with drawers and tabs. A developer should be able to provide the panel contents, choose its placement and keep a live chart mounted while borrowing keyboard, focus and visibility behavior.

Two observations explain the proposed boundary.

- **Same appearance, different behavior.** [Urbane](../../../usecases/src/urbane/src/ui.ts#L122) and [Shadows](../../../usecases/src/shadows/src/ui/workspace.ts#L53) both show City, Local and Impact. In Urbane the user advances after selecting neighborhoods and then a building. In Shadows the user switches analysis modes, which change the map tools and the meaning of the sliders. Share the numbered buttons and selected styling. Keep the rules for advancing, clearing tools and recomputing results local.
- **Different appearance, same behavior.** A chart drawer, a filter drawer and a proposal inspector should all prevent keyboard focus from entering hidden content. That behavior deserves one implementation even when the layouts look different.

## What each application uses

All five use `choices()` and `bindUrl()`. Their use of DOM components varies considerably. TaxiVis and Chronicles import `styles.css`, which includes the tokens. Pulse, Urbane and Shadows import `tokens.css` and style their own elements. The latter three also share [startup CSS](../../../usecases/src/shared/loading.css) and [DOM helpers](../../../usecases/src/shared/ui.ts) outside the package.

| Application | Public UI features in use | Application-owned HTML, CSS and behavior |
| --- | --- | --- |
| [TaxiVis](../../../usecases/src/taxivis/workspace.ts) | `Latest`, floating layout, bars, drawers, panels, tabs, toggles, segmented buttons, select, actions and loading overlay | [Time windows and repeat controls](../../../usecases/src/taxivis/main.html#L93), endpoint legend, drawer placement, split analysis and camera synchronization. Static buttons also reuse UI classes. |
| [Urban Chronicles](../../../usecases/src/chronicles/main.ts#L118) | `Latest`, `Opening`, floating layout, drawers, panels, bars, actions, checkbox, selects, loading and progress | Breadcrumbs, legend, drawer triggers, [matrix navigation](../../../usecases/src/chronicles/matrix.ts), plots and adaptive pagination. Most controls are mounted dynamically. |
| [Urban Pulse](../../../usecases/src/pulse/ui.ts) | `linked()`, region and URL codecs. The app builds its own controls using the tokens. | [Two map cards and monitor](../../../usecases/src/pulse/main.html#L20), tabs, per-city retry and loading, time filters, playback and brush preservation. The [request queue](../../../usecases/src/pulse/heatmap.ts#L270) is local. |
| [Urbane](../../../usecases/src/urbane/src/ui/workspace.ts) | `Latest`, `linked()`, tabs and [KPI grid](../../../usecases/src/urbane/src/ui/proposal.ts#L19) | Stage controls, inspector, table and chart arrangement, CSV import, [weight rows](../../../usecases/src/urbane/src/ui/indicators.ts#L69), proposal editing and comparison. |
| [Shadows](../../../usecases/src/shadows/src/ui/workspace.ts) | `Latest`, ring and date codecs, [date input](../../../usecases/src/shadows/src/ui/period.ts#L7) inserted into an existing toolbar | Mode buttons, solar date and time presets, range card, inspector, monthly panel, attribution controls, [progress and cancellation](../../../usecases/src/shadows/src/ui/analysis.ts#L55). |

### Source footprint

| App | Distinct DOM functions | DOM call sites | Static form controls | HTML lines | CSS lines |
| --- | ---: | ---: | ---: | ---: | ---: |
| TaxiVis | 11 | 22 | 17 | 138 | 255 |
| Chronicles | 10 | 30 | 0 | 58 | 825 |
| Pulse | 0 | 0 | 13 | 147 | 488 |
| Urbane | 2 | 2 | 27 | 190 | 900 |
| Shadows | 1 | 1 | 33 | 218 | 711 |
| **Total** | | **55** | **90** | **751** | **3,179** |

At commit `933cc11c`, I counted direct calls to named imports from `@urban-toolkit/autk-ui/dom` in each application's TypeScript syntax trees. A call in a loop counts once. Static controls count opening tags for button, input, select and textarea in each `main.html`. Line counts exclude blanks, include comments and cover only `main.html` and `main.css`. They omit shared files. These measures overlap. A static button can use library styles, and a factory can replace a placeholder. They do not measure the percentage of the finished interface provided by the library.

## What users see

The five apps have a recognizable visual family. They use light surfaces, compact floating headers, blue accents and similar rounded controls. The desktop brand titles measured 13.3 px in four apps and 15.2 px in Chronicles. The same rem-based token resolves differently when an app changes the root font size. A 13 px token specified as 0.8125 rem becomes 11.375 px under a 14 px root. Urbane's guide rendered at that size.

The more consequential differences appear when space runs out or users navigate with the keyboard.

| App | Observed at 1440 × 900 and 1024 × 768 | Observed at 390 × 844 |
| --- | --- | --- |
| TaxiVis | The centered toolbar moves below the title at the smaller width. | Toolbar rows stack and the main actions remain visible with drawers closed. |
| Chronicles | The matrix shows fewer rows per page as the Trends drawer shrinks. | The legend starts at x = 236 and spans 209 px. It extends 55 px beyond the screen and visually covers the Filters and Trends buttons. Their centers still receive pointer hits. |
| Pulse | At 1024 px the monitor moves below the maps. | The page scrolls vertically to 1,364 px. The monitor starts below the maps. This is a useful alternative to squeezing panels together. |
| Urbane | The open inspector covers part of the instruction line even at desktop width. | The header covers the guide text and display controls overlap the legend. |
| Shadows | At 1024 px the date controls begin overlapping the range card. | The 434 px guide extends off both sides. Hit testing at the center of **both** range sliders returns the date input. The mode bar obscures the title. |

**Keyboard checks.** With the inspector closed, Tab reached `closeInspectorBtn` in Urbane and `closeInspector` in Shadows. Urbane sets `aria-hidden` and both apps move the element offscreen. Neither inspector was inert. Escape on a button inside the reopened inspector left it open in both apps. Define Escape priority explicitly when a map tool is active.

In TaxiVis and Chronicles the closed drawers were inert. With no drawing tool active, Escape closed Selection and Filters respectively and focus returned to a button. In Pulse, ArrowRight moved focus from Rank Overview to Similarity Search and Home returned it to Rank Overview.

**Method and limits.** I loaded the five local default pages in Chrome 159 with WebGPU and resized each from desktop to tablet to phone width. I repeated the three problem layouts on a fresh 390 px load, checked element bounds and used `document.elementFromPoint` at control centers. The keyboard pass used desktop width, up to 70 Tab presses per drawer check, then an open and Escape check. Chronicles emitted a ResizeObserver warning during resizing. The overlap also appeared on a fresh load. These are targeted checks in a desktop browser, with no physical touch device or screen reader testing. The initial cold TaxiVis load stayed at the catalog screen during one capture attempt. Subsequent runs loaded the bundled sample.

## Which abstractions would help?

| Pattern | What already works | Smallest useful next step | Keep with the app |
| --- | --- | --- | --- |
| Drawers in four apps | [`drawer()`](../../../autk-ui/src/components/overlays.ts) manages inert state, close button, heading and body. | Try the existing drawer first. Pilot an optional trigger binding for expanded state, focus return and scoped Escape. Test an existing-element binding only if mounting the current drawer is disruptive. | Which drawer closes first, whether multiple drawers stay open, map drawing priority and URL history. |
| Tabs in three apps | [`tabs()`](../../../autk-ui/src/components/controls.ts) implements keyboard navigation and ARIA relationships. | Let the same implementation target caller-provided panels and stable IDs. [Urbane](../../../usecases/src/urbane/src/ui/workspace.ts#L59) rewrites IDs and moves children. [Pulse](../../../usecases/src/pulse/ui.ts#L238) repeats the keyboard logic. [TaxiVis](../../../usecases/src/taxivis/workspace.ts#L143) already moves the tab list to a drawer header. | Remeasuring a revealed chart, retaining brushes, guidance text and deciding when to recompute. |
| Titles and actions in five apps | [`bar()`](../../../autk-ui/src/layout/workspace.ts), [component styles](../../../autk-ui/src/styles/layout.css) and [numbered buttons](../../../autk-ui/src/components/controls.ts) already exist. | Show a recipe for static headings, logo links and responsive placement. Preserve the heading element. The brand factory creates a span. | Navigation destination, alignment with map tools and workflow eligibility. |
| Loading and progress in five apps | [Loading, progress, guidance and error components](../../../autk-ui/src/components/feedback.ts) support local feedback and optional cancellation. | Document startup markup before JavaScript runs and reuse one set of styles. Keep the cancellation button accessible while work settles. | Per-city retries, which task owns progress, how to cancel and when a result becomes stale. |
| Different controls with similar numeric input | [`rangeSlider()`](../../../autk-ui/src/components/controls.ts) supports formatting and input or change commits. | Try changing bounds, captions and disabled state without replacing the focused input. Evaluate this before adding an editor. | Urbane's active weights share a budget of one. Shadows changes from ordered endpoints to independent color maxima. |
| Crowded layouts | [`floatingLayout()` and `gridLayout()`](../../../autk-ui/src/layout/workspace.ts) provide slots. | Start with a compact layout example that reserves space for the legend and wraps or relocates tools. Verify on a second app before extending the layout API. | Whether to stack, collapse or hide a tool. Map continues to own its map controls. |

A comparison of top-level CSS rules found 24 matching groups across at least two apps, using identical selectors and ordered property, value and priority lists. Some are generic resets. Others are specific to the building editors. Shared height-edit styles could live alongside the two examples in `usecases/src/shared` without adding building concepts to the public UI package.

## How much code could move out of the apps?

**Measured in an isolated fixture.** I kept the existing header, logo and h1 markup for Pulse, Urbane and Shadows, applied the existing bar, badge and title classes from `styles.css`, and kept local positioning and sizing rules. The three header blocks went from **115 to 25 nonblank CSS lines**. All nine titles fit inside their headers. Eight outer boxes kept their dimensions. Urbane's narrow header became 5 px narrower. Font weight, badge size and line height changed, so this measures a possible consolidation with the library's appearance. It does not establish pixel equivalence or fix overlap with other controls.

| Area and inspected ranges | Current nonblank lines | Potential reduction in app code |
| --- | ---: | ---: |
| Brand CSS in [Pulse](../../../usecases/src/pulse/main.css#L45) 45–85, [Urbane](../../../usecases/src/urbane/main.css#L56) 56–95 and [Shadows](../../../usecases/src/shadows/main.css#L55) 55–94 | 115 | 90 in the fixture |
| Guide and progress CSS in [Urbane](../../../usecases/src/urbane/main.css#L186) 186–233 and [Shadows](../../../usecases/src/shadows/main.css#L223) 223–262 | 82 | 25–40 if the apps accept shared styling and retain placement and overrides |
| Tab wiring in [Pulse](../../../usecases/src/pulse/ui.ts#L238) 238–280 and [Urbane](../../../usecases/src/urbane/src/ui/workspace.ts#L59) 59–76 | 58 | 10–25 after retaining panel mappings, plot refresh and history callbacks |
| Drawer wiring in [TaxiVis](../../../usecases/src/taxivis/workspace.ts#L89) 89–124, [Chronicles](../../../usecases/src/chronicles/main.ts#L167) 167–182 and [Urbane](../../../usecases/src/urbane/src/ui/workspace.ts#L40) 40–51 | 63 | 5–20 after retaining ordering, focus destinations and state changes |

The four samples total 318 lines. The **130–175 line** opportunity combines the header experiment with three judgment ranges. It assumes shared styling is acceptable. Only the header change was tried. These are local reductions before any additional library code, tests or migration costs. They exclude shared startup helpers, which other apps also use. The main reason to share drawer behavior is avoiding hidden focus targets, even if the line count barely changes.

## A concrete decision for the next iteration

1. **Fix existing behavior independently of the API decision.** Verify both hidden inspectors and the Shadows monthly panel skip keyboard focus. Check that critical controls remain reachable on narrow layouts. Existing DOM capabilities suffice for these fixes.
2. **Pilot two very different consumers.** Use Urbane and Pulse to test whether tabs can preserve panel node identity, plot state, existing IDs, independent styling, URL replay and keyboard behavior with one implementation. For drawers, use TaxiVis and Chronicles as references for focus and dismissal.
3. **Choose the public surface after the pilot.** Prefer an example when composition already works. Extend a component when the same behavior needs repeated wiring. Leave domain rules in applications. Keep the root import DOM-free, and keep UI independent of DB, Map, Plot and Compute.

A fixed dashboard template, a building proposal widget and an automatic query scheduler would each bake in decisions these applications make differently. The [asynchronous scheduling proposal](../../next/06-WORKSPACE-UI.md#proposed-scheduling-api) remains a separate question. This review found one clear consumer for Pulse's exact queue policy.
