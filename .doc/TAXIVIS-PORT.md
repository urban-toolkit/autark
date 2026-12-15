# TaxiVis port assessment

**Recommendation — integrate TaxiVis as the sixth use case at `usecases/src/taxivis/main.html`.** Preserve its query semantics, datasets, map interactions, and linked charts. Refactor the state, refresh loop, rendering lifecycle, and interface around the workspace packages. Use the January 1% sample as the default and keep the larger datasets opt-in.

This is a pre-implementation assessment. The proposed paths, controls, and migration steps describe future work. The upstream code and the app in this repository have separate release histories.

## Scope and evidence

| Baseline | What was checked |
| --- | --- |
| [TaxiVis at a5c6cf9](https://github.com/ctsilva/taxivis-autark/tree/a5c6cf9c355dc1d61097e2401e6fe106317ee08a) | Source, package configuration, HTML, CSS, preparation and download scripts, dataset catalog and metadata, and the 12 upstream tests. |
| [Autark at 04fb91f](https://github.com/urban-toolkit/autark/tree/04fb91f43a2df6fad8ede1cf7072e0f7c95d9e2a) | Local workspace APIs, generated declarations, use case catalog and build configuration, existing build output, and [5.0 migration notes](RELEASE-5.0.0.md). |
| Compatibility probe | TypeScript checked upstream sources in a temporary checkout against this repository's installed workspace packages. Module resolution was redirected in memory. No upstream scripts ran. |

The source already uses Autark 5.0 release candidate 3 for core, DB, map, and plot. Its UI dependency is a vendored `0.1.0-prototype.2` archive. The target workspace already declares the four stable packages, local `autk-ui`, and D3. Treat the UI implementation in this checkout as the API contract while publication is pending. The port needs no separate package, vendored UI, lockfile, or framework.

**Verified compile findings.** Under the upstream compiler settings, the 16 TypeScript files produced one diagnostic. `src/autkplot.ts:10` imports `onBrushEnd`, which the current UI package does not export. Under [usecases/tsconfig.json](../usecases/tsconfig.json), checking the application entry and dependencies exposed five additional unused declarations. Remove the `Query` imports in `main.ts` and `panels.ts`, `End` in `sql.ts`, `gray` in `state.ts`, and `Show` in `timecard.ts`. Retain workspace strictness. These checks establish the initial compile delta only.

**Verification limits.** Dataset sizes and row counts below come from the upstream catalog, metadata, and README. The review excluded bulk data and the prototype archive. It did not run upstream tests, execute trip queries, measure memory, or exercise WebGPU, browser gestures, or hosted delivery. The checks below are acceptance criteria for implementation.

## Behavior to preserve

| Workflow | Contract |
| --- | --- |
| Create and compare | Double-click a neighborhood, draw a polygon or rectangle, or drag a directed arrow between places. A new action starts a query. Shift adds to the active query. Picking a selected place can remove it. Preserve query activation, colors, deletion, undo, and removal of empty queries. With no query, show all trips subject to the template time filter. |
| Filter space | Support pickup, dropoff, and either end. An arrow always tests its origin at pickup and destination at dropoff. Preserve drawn-region precedence when resolving overlapping endpoints and reject invalid rings. |
| Filter time | Give every query a window and recurrent weekday/hour masks. Keep presets, drag selection, manual edits, stepping, and time-chart brushing. Treat the records as New York wall-clock timestamps, independent of browser time zone. |
| Filter attributes | Preserve open-ended ranges for duration, distance, fare, tip, and fare per mile. Preserve the exclusion of distances below 0.1 mile from fare-per-mile values. A scatter brush focuses results across queries. “Keep as a range” applies the attribute interval to the active query. |
| View the map | Keep gray tiles, Manhattan gray vectors, and OSM. Preserve pickup blue, dropoff orange, separate query colors, hover counts, neighborhood ranking, and pickup/dropoff aggregation. Auto switches above 20,000 matching trips per query. Preserve the 640 × 640 heat grid and quantile classes. |
| Compare charts | Preserve hourly counts or attribute means, weekly rhythm, overlaid histogram shares, and up to 4,000 sampled scatter points per query. Empty mean buckets must remain gaps. Small multiples compare days or queries over the same extent and color scale, with a 14-slice cap and overflow indication. |
| Export and recover | Export filtered rows with their query and neighborhood names, report truncation at 250,000 rows, and preserve dataset selection and saved views. Keep keyboard undo and progressive Escape behavior. |

Source references include the [interaction guide](https://github.com/ctsilva/taxivis-autark/blob/a5c6cf9c355dc1d61097e2401e6fe106317ee08a/README.md), [query engine](https://github.com/ctsilva/taxivis-autark/blob/a5c6cf9c355dc1d61097e2401e6fe106317ee08a/src/engine.ts), and [SQL definitions](https://github.com/ctsilva/taxivis-autark/blob/a5c6cf9c355dc1d61097e2401e6fe106317ee08a/src/sql.ts).

## Target architecture

Keep the application within the existing Vite workspace. The following files are proposed under `usecases/src/taxivis/`. Introduce each as its responsibility moves over.

| Upstream responsibility | Target | Implementation decision |
| --- | --- | --- |
| `main.ts`, globals in `state.ts` | `main.ts`, `app.ts` | Mount the workspace, initialize dependencies, coordinate updates, and expose a single cleanup path. Replace the global mutable `S`, template, and refresh hooks with instance-owned resources and explicit inputs. |
| `selection.ts`, query state | `queries.ts` | Own one live `NamedSelection` per query. Keep per-query time, ranges, color, and role. Subscribe once to each selection. Dispose listeners on removal and restore. |
| `link.ts`, `urlstate.ts` | `view.ts`, `links.ts` | Define typed fields, validate snapshots, migrate legacy links, and bind history. Store serializable values separately from live selection objects. |
| `engine.ts`, `sql.ts`, data loading | `data.ts`, `sql.ts`, `engine.ts` | Keep SQL builders testable. Scope the DB, region tables, and series cache to a dataset session. Pass immutable request snapshots to the engine. |
| `mapview.ts`, `proj.ts`, `multiples.ts` | `map.ts`, `multiples.ts` | Own layer updates, drawing tools, map camera, and shared-scale comparison views. Keep specialized density rendering where needed. |
| `autkplot.ts`, plotting in `panels.ts` | `plots.ts` | Own plot instances, registration, collection updates, brushes, and disposal. Keep D3 for specialized marks and overlays. |
| `index.html`, `wire.ts`, `timecard.ts`, `panels.ts`, `style.css` | `main.html`, `ui.ts`, `time.ts`, `main.css` | Use the DOM components for layout and standard controls. Keep the recurrence matrix, editable query list, and analytical legends in the app. |

### Feature identity and selection semantics

The original app already uses `RegionDrawer`, `NamedSelection`, `selectionSql`, `regionPredicate`, and `TableLayout`. Preserve that model. The main design issue is the relationship among **collection positions, trip table keys, and predicates**.

1. Use zero-based positional IDs within each FeatureCollection. The map's neighborhood selection, hover, and skipped features refer to its own collection. Keep that order fixed. Validate the association between the raw WGS84 features and the projected collection once when loading.
2. The source CSV stores neighborhood codes in `pu_nbhd` and `do_nbhd`. Zero means outside all neighborhoods. The source resolves a picked index through `properties.id` and uses one-based lookup conventions. Directly passing position zero into those columns would select outside trips. Build a validated code-to-position lookup once, map unmatched zero to SQL NULL, and expose normalized pickup/dropoff columns to `TableLayout`. Retain original codes for legacy links and CSV output. Reject duplicate or missing codes. Avoid per-event name matching.
3. A trip is a DB row. A dot, scatter sample, histogram bin, and hourly aggregate can each have different feature positions. Pass map and plot data as FeatureCollections at their rendering boundaries. Use `linked<number[]>` only between views sharing the same positions. Where a positional join is needed across samples, carry the trip row ID as a property and resolve it locally. Never interpret a chart row index as a neighborhood or trip ID.
4. A scatter brush defines a predicate in hour and attribute units. Apply it to the full filtered table, including unsampled rows. Save those bounds and the attribute. A sample's selected IDs alone cannot reconstruct the answer. Keep regional geometry in WGS84 and preserve the existing endpoint roles.

The [Manhattan taxi gallery example](../gallery/src/autk-map/manhattan-taxi-flows.ts) is a reference for the map and DB APIs. Its separate geometry and trip files require an explicit equivalence check before any reuse.

### Query execution and consistency

Maintain the source's different filter scopes. One global filtered table for all views would change the analysis.

| Output | Filter scope |
| --- | --- |
| Hourly series | Spatial predicate and saved attribute ranges across the dataset. Include the measure in the cache key. Show the window and recurrence as overlays. |
| Weekly rhythm | Spatial predicate, saved ranges, and window. Keep all recurrence cells visible as context. |
| Scatter context | Spatial predicate, saved ranges, window, and recurrence. Sample after filtering and before applying the scatter brush. |
| Count, histogram, map, neighborhood totals, export | Apply all filters, including the scatter predicate. Preserve per-query membership when a trip matches several queries. |
| Small multiples | Preserve the source's day/query grouping and time filters. Verify results independently against `runMultiples` and use the same color domain across slices. |

Use `AutkDb.loadCsv`, `loadGeojson`, `getLayer`, and `rawQuery`. Reuse the source's region-table approach with a cache keyed by dataset, ring, and pickup/dropoff role. Deduplicate in-flight creation, remove failed promises, and bound retained tables and series. A ring edit invalidates affected results. Validate dates, masks, numeric ranges, and coordinates before SQL construction. Allow only declared attributes, table layouts, and dataset filenames.

The source checks a refresh counter at several points, reads mutable settings between awaits, and reports errors even after a request becomes obsolete. Use `Latest` to guard success, errors, progress, and small multiples. Snapshot before starting work, coalesce edits from a single action, and publish a complete result only if it is current. A stale request may still use DB time. Serialize expensive refreshes with one pending latest snapshot if requests accumulate. Keep export tied to the snapshot at click. Use `Opening` only if an optional pane owns an asynchronously created resource.

### Plot and map migration

- Replace the two prototype `onBrushEnd` calls with typed `PlotEvent.BRUSH` and `PlotEvent.BRUSH_X` listeners. Commit user edits on the pointer's end phase, including an empty scatter brush. Ignore API replay. Read numeric x/y ranges for scatter and first/last categorical keys for time. Test the final bucket boundary.
- Use `preserveBrushOnResize` and `setBrushExtent` when restoring a plot. The [current implementation](../autk-plot/src/plot-base-interactive.ts) reads normalized or pixel extents. Derive them from restored data bounds and the displayed scales, accounting for the inverted y-axis. Keep the visible rectangle even when it contains zero sampled marks. Clear it explicitly with `setBrushExtent(null)`.
- Assess the built-in multi-series line plot against missing buckets, time shading, selection, and annotations. Keep the registered drawing if those semantics differ. Preserve the custom histogram's overlaid translucent shares. Reuse plots via `updateCollection` where their configuration allows it. Destroy replaced plots and detach events, including the histogram currently constructed without a retained handle.
- Use map-native drawing and picking, separate hover from selection, and keep layer order explicit. Compare SQL heat binning against `lonLatToCrs` in EPSG:3395. Verify north/south raster orientation with known points. Keep small-map canvases lightweight. The current bottleneck needs measurement before introducing a compute pipeline.
- Preserve [camera state conventions](../usecases/src/shared/camera-param.ts) for new shared links. Save on camera end and restore after layout sizing. Camera-only changes should refresh the visible extent of small multiples without rerunning unrelated charts.

### URL compatibility and history

The source writes repeated `q=` parameters, encodes neighborhood names or numbers, and replaces the hash after a delayed refresh. [choices.read](../autk-ui/src/choices.ts) uses `params.get(key)`, which reads only the first occurrence. A direct mapping of `q` to a single field would silently drop comparisons.

Use a versioned canonical hash with one custom field containing the ordered query snapshots and explicit flow endpoints. Use `choice`, `flag`, `integer`, `decimal`, `numbers`, `custom`, and `omitDefault` as appropriate. Preserve the dataset, active query, template time, recurrence, display settings, measures, attribute bounds, brush, basemap, split mode, estimate, and neighborhood endpoint. Keep transient hover, pending work, and tool gestures out of the URL.

Read the dataset first. Once its catalog and geometry are ready, run the upstream legacy decoder on the original hash **before** calling `bindUrl`. Validate every repeated query together, retain the source's 50-query read limit with explicit feedback for excess input, resolve slugs and arrows, and normalize using `replaceState` while preserving unrelated parameters. Validate windows intersect the dataset and have positive duration after clipping. Rebuild selection subscriptions once. Use the same migration path on later navigation to legacy entries. Maintain dataset switching as a session restart, with Back restoring the prior dataset and view.

Use `bindUrl(view, { part: 'hash' })`. Push discrete edits such as adding a query or committing a time window. Replace continuous navigation and defaults. This deliberately adds browser history steps to the original replace-only experience. Keep Ctrl/Cmd-Z scoped to the active selection and native text editing in inputs. Persist edits independently of SQL completion. Test long polygon links and malformed input. Avoid silent truncation or replacement of a valid multi-query view.

## Interface and design

TaxiVis now uses the native `autk-map` selection rail. The `selectionDrawing` handlers pass completed gestures to TaxiVis for query assignment, Shift grouping, and neighborhood lookup. The map and query engine share the same named selections, so move, delete, and undo update the SQL results. The application still owns its pickup, dropoff, density, and neighborhood count legend.

Use a desktop `gridLayout` with a top toolbar spanning both columns, a large map at left, and a scrollable analysis pane at right. Put a container-sized `floatingLayout` inside the map cell. On narrow screens keep a usable map and move the analysis pane into a drawer. Reparent mounted content and resize plots without recreating queries.

| Location | Proposed contents |
| --- | --- |
| Grid header | `bar`, dataset `select`, estimate `checkbox`, export and help actions. Hide estimate for the census week. |
| Map stage and slots | Map canvas in `stage`, drawing tools in `topLeft`, navigation actions in `topRight`, `guideBar` in `topCenter`, key and status near the bottom. Reserve space for map UI and attribution. |
| Analysis pane | `panel` for query list and time, `kpiGrid` for totals, `segmented` for endpoint roles, `select` for measure and attribute, paired nullable `numberInput` fields for open ranges. Use tab panels only where hiding a chart preserves comparison. |
| Time and comparisons | `dateInput` for calendar dates, native time inputs for hours and minutes, grouped step buttons, custom accessible weekday/hour matrix, and small multiples sharing a scale. |
| Progress and errors | `loadingOverlay` for startup, `progressBanner` for active work, `errorToast` for recoverable failures. Keep dataset recovery available on load failure. |

Bind controls to the current query through a disposable editor model or keyed adapters. A change in the active query must never overwrite another query's values. Preserve simultaneous tool mode and query endpoint settings. Use `button`, `iconButton`, and `buttonGroup` for commands. Keep mutually exclusive modes in state. Import `@urban-toolkit/autk-ui/styles.css` once, scope overrides to the TaxiVis root, and use tokens for surfaces, typography, radii, and focus styling. Preserve analytical colors and add text or symbols for meaning. Check keyboard navigation, focus return, Escape priority, and usable hit areas.

## Data, attribution, and production delivery

| Dataset | Reported trips | CSV size | Default delivery |
| --- | ---: | ---: | --- |
| `jan1` | 144,897 | 17 MB | Included January 1% sample, counts estimated at ×100 when enabled |
| `jan` | 1,443,918 | 166 MB | Optional January 10% sample, ×10 |
| `blizzard` | 3,185,858 | 305 MB | Optional February 4–10 full week, ×1 |

Place data under `usecases/public/data/taxivis/` and use `import.meta.env.BASE_URL` consistently. Include the catalog, metadata, default CSV, neighborhoods, and four OSM layers, subject to redistribution review. The upstream reports about 12 MB of OSM context. Fetch the vector context on demand. Keep local large CSVs and partial downloads ignored and prevent optional files from entering ordinary production builds through Vite's public directory copy. Offer a workspace download script targeting a separate local dataset directory, validate metadata and size, and publish completed files atomically. Show availability in the menu and a working fallback for missing downloads, including HTML fallback responses.

Preserve the [MIT notice and Claudio Silva's copyright](https://github.com/ctsilva/taxivis-autark/blob/a5c6cf9c355dc1d61097e2401e6fe106317ee08a/LICENSE) with adapted code. Document TLC trip provenance, the original TaxiVis neighborhood source and repairs, OSM attribution and ODbL terms, and provider-specific tile credits. Confirm redistribution terms separately for each dataset before committing data. The code license alone cannot establish those terms. Preserve preparation instructions and the [optional data release](https://github.com/ctsilva/taxivis-autark/releases/tag/data-2013).

**Production dependency.** The [source Vite plugin](https://github.com/ctsilva/taxivis-autark/blob/a5c6cf9c355dc1d61097e2401e6fe106317ee08a/vite.config.ts) emits two DuckDB workers and two Wasm files. The current local `usecases/dist/assets` lacks those files. The workspace DB resolves self-hosted assets relative to its module by default. Emit the MVP and EH bundles from the resolved workspace package into a known build directory and pass the corresponding base URL to `AutkDb.init` if necessary. Test dev and production paths separately. Verify actual worker startup, Wasm content type, and a successful query on a nested deployment path. Confirm other DB use cases continue to work.

### Repository changes planned

- Add the TaxiVis HTML entry to [Vite](../usecases/vite.config.ts) and a card to the [catalog](../usecases/src/index.ts). Use existing map, DB, and plot tags. The catalog currently has no UI tag. Introducing one would require consistent tagging across existing cases.
- Check the UI workspace's watch and dependency optimization behavior during development. Add UI to the existing lists if necessary. Keep route-relative links and asset prefixes compatible with the hosted site.
- Document startup, datasets, credits, controls, and limitations in the use case README and link from [the workspace guide](../usecases/README.md). Keep app tests under `usecases/test`. No root test directory is needed.
- Avoid modifying published package APIs until a reproducible limitation emerges. The removed brush helper has a direct replacement in the current event API.

## Implementation order and acceptance gates

| Stage | Deliverable | Exit check |
| --- | --- | --- |
| 1. Establish the baseline | Record source fixtures for the January default, grouped queries, a directional flow, a drawn region, recurrence, a brush, and export. Record dataset provenance and verify the distribution plan. | Run the 12 original cases in an isolated baseline environment. Record deterministic query answers and sample-independent comparisons. |
| 2. Prove delivery | Register the route, add the scoped data loader and runtime assets, initialize map and DB, then tear them down. | Development and production preview both open the default data from a nested base URL. Confirm 144,897 rows and an actionable missing-file state. |
| 3. Port analytical logic | Bring over the pure spatial, temporal, SQL, and export behavior. Introduce positional lookup, immutable requests, region caches, and cancellation guards. | Compare results with source fixtures and independently calculated small-table answers. |
| 4. Integrate UI and links | Build the layout, controls, query editor, and legacy migration. | Restore multi-query links, switch datasets, undo, reload, and use Back and Forward without losing a query or duplicating a listener. |
| 5. Integrate visualizations | Add map modes, plots, brush replay, and small multiples. | Verify pointer and keyboard interactions in a WebGPU browser at desktop and narrow widths. Compare sampled distributions and exact aggregates. |
| 6. Validate and document | Run regression tests, production builds, performance checks, and asset review. | Record results, browser and device, bundle sizes, known limits, and accepted differences before merging. |

### Regression matrix

- **Unit and SQL.** Migrate the 12 source cases to Vitest. Add first-position versus outside-code tests, reversed arrows, boundaries, overlapping regions, duplicate paths, invalid windows, leap dates, open ranges, missing means, empty brushes, and malformed repeated parameters. Run real DuckDB queries on a tiny deterministic table in addition to checking generated SQL.
- **History and interaction.** Verify one refresh per gesture, no query on hover, clear and reapply brushes, restore at a different viewport width, test a rectangle with no sampled points, validate camera replay, and confirm the final time bucket is included as intended. Test a legacy hash containing at least two queries and a flow.
- **Concurrency and lifecycle.** Delay old reads and failures, switch datasets during startup, close comparisons during rendering, repeat mount and disposal, and retry failed table creation. Confirm the latest result owns both status and charts. Check that workers, GPU resources, listeners, and cached tables are released.
- **Performance and correctness.** Measure cold start, warm brush latency, large-region creation, peak memory, and export on the same device against upstream. Test the larger datasets separately. Check counts and estimates independently, means stay unscaled, and CSV truncation is explicit. Compare geographic landmarks and bins rather than random dot positions.
- **Repository checks.** Run `make verify`, `npm run build -w gallery`, `npm run build -w usecases`, and targeted browser tests via `npm run test:browser -w usecases -- taxivis` once added. Check the catalog and existing use case routes in production preview. Record live WebGPU checks separately from mocked tests.

The highest-priority work is proving data delivery, feature identity, and multi-query link compatibility. These can fail silently even after a successful TypeScript build. The later UI stages should use those verified results as their reference.

## Paper comparison and implementation status

Ferreira, Poco, Vo, Freire, and Silva described the original TaxiVis in *Visual Exploration of Big Spatio-Temporal Urban Data: A Study of New York City Taxi Trips*. Sections 4 and 5 describe the query model and interface. Figures 1, 4, 5, 6, 7, and 11 illustrate the workflows below. The current case study ports the 2013-data Autark adaptation, whose data coverage and interaction model differ from the paper's desktop system.

| Paper workflow | Current TaxiVis use case | Gap |
| --- | --- | --- |
| Spatial and directional selection | Neighborhood picking, drawn polygons and rectangles, directional arrows, and pickup/dropoff/either-end queries. | The native editor now supports moving regions and deleting drawn parts. Reshaping individual vertices and selecting by ZIP code or borough remain open. |
| Query composition | Shift adds spatial clauses to the active query. Each query has its own time and attribute filters. | Group or split existing queries while retaining the constraints on each clause. The paper's broader query algebra also describes intersection and complement. |
| Temporal exploration | Time windows, stepping, weekday/hour recurrence, time-series brush, and daily small multiples. | Dropoff-time or both-end time constraints, month/year recurrence, and arbitrary comparison intervals. The sample datasets cover a limited part of 2013. |
| Attribute refinement | Numeric ranges and a scatter brush that can become an attribute range. | Brush a histogram directly, select categorical values, and choose both scatter axes. |
| Comparison | Color-linked charts and shared-scale density small multiples per day or query. | Independent side-by-side map-and-chart workspaces with optional camera and chart-scale synchronization. |
| Map detail | Trip dots, density, neighborhood aggregation, and hover counts. | Zoom-adaptive spatial subsampling and additional aggregation geometries. The port samples dots up to a fixed limit and switches large results to density in Auto mode. |

The most useful layout ideas are to keep the active time window visible while viewing the map, use the same query colors across views, and place comparison maps beside their summaries. TaxiVis now shows the active window above the Charts and Filters tabs. The paper's side-by-side layout is a reference for synchronized comparisons.

### Original port plan still open

- **Data and analytical parity.** The sample starts in a nested production build, and the 12 migrated upstream regression tests pass. The independent fixture-based SQL comparison, end-to-end runs of the optional datasets, and redistribution review for each dataset are still open.
- **Architecture.** The query engine snapshots inputs and guards outdated results with `Latest`. The app still holds session state in its existing module-level store. Neighborhood positions are mapped to source codes at the map/SQL boundary, and the region-table cache still needs a retention policy.
- **Navigation and lifecycle.** Browser checks covered default startup, heat-map switching, Back, a legacy link with multiple queries, a time-series brush, rectangle drawing, and opening/closing comparisons. The plan still calls for camera and brush replay across widths, a legacy flow in the browser, dataset-switch races, remount and teardown checks, and production route checks for the other use cases.
- **Performance.** Cold start, brush latency, large-region work, peak memory, and export benchmarks against upstream remain open.

Paper parity is a separate scope decision. If expanded, prioritize in-place region editing, histogram brushing, and synchronized comparisons. Query regrouping across different time and attribute constraints requires a query-model design before adding controls.
