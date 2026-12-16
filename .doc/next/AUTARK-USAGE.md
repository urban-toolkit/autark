# How Autark supports five paper-based applications

The counts and app descriptions record the audited revision. The demo workspace now shares a DuckDB asset directory and starts DuckDB during Urban Chronicles startup. The API appendix reflects current source. [Deployment update](01-PACKAGE-FOUNDATION.md)

Library design review · [Source revision 2a8321ff](https://github.com/urban-toolkit/autark/tree/2a8321ff87bf6aa4cfcaa07ca2d449604acced3c) · December 16, 2026

[Impact](#what-autark-changes-for-an-app-author) · [Usage counts](#measured-use) · [TaxiVis](#taxivis) · [Urbane](#urbane) · [Urban Pulse](#urban-pulse) · [PLUTO](#urban-chronicles-pluto) · [Shadows](#shadows) · [Recurring work](#recurring-work) · [Library roadmap](#library-roadmap) · [Measurement plan](#how-to-measure-the-payoff) · [API inventory](PAPER-APP-API.md)

## What Autark changes for an app author

**Autark already supplies most of the infrastructure for displaying and querying a city in a browser.** In every app, developers can start with a spatial database, a WebGPU map that picks features, a plot host, shared geometry or color primitives, and typed URL state. The clearest example is TaxiVis. A drawn flow becomes an editable object and then a database predicate through public APIs. A developer can change the chart or the trip schema without writing a drawing engine or a polygon predicate compiler.

**The repeated work begins when a result has to survive a change of representation.** A picked feature becomes a business key, then a row in a differently ordered chart. A saved query becomes a rectangle on a newly scaled plot. A building becomes a mesh, but the analysis also needs the wall heights used to build it. Each of these conversions currently makes an app responsible for an invariant that a library could enforce once.

**Prioritize three small contracts** for the next round of library work. Give core a reversible key-to-position index, let plot restore brushes in data units, and expose the part heights core already resolves for triangulation. In parallel, document projected distances and prototype an explicit measurement CRS in DB. These recommendations favor repeated code and possible silent changes to results. The [roadmap](#library-roadmap) names acceptance tests and lower-cost alternatives.

**Autark's contribution varies by research task.** Urbane runs its own score on a toolkit GPU pipeline. Pulse uses the DB for interactive density but computes topology offline. Chronicles uses the toolkit for exploring preprocessed history. Shadows reuses meshes while implementing its live depth and attribution algorithms separately. Assuming that every WebGPU application uses the compute package for its main analysis would reverse a key conclusion of this study.

| Package | Evidence across the five apps | What an author can delegate | Work still visible in the apps |
| --- | --- | --- | --- |
| [autk-core](../../autk-core/src/index.ts) | 5 live consumers | Geometry, coordinate transforms, camera snapshots, color scales, selection objects, building normalization and meshes | Stable keys, height interpretation, units, time semantics |
| [autk-db](../../autk-db/src/index.ts) | 5 live consumers, including one deferred import | Browser DB initialization, ingestion, spatial joins, selection SQL, heatmap generation and raw SQL execution | Attribute predicates, query scope, temporary table ownership, worker deployment |
| [autk-map](../../autk-map/src/index.ts) | 5 live consumers | Rendering, tiles, feature hits, gestures, selection, drawing, thematic and raster updates | Remapping hits, coordinating layer changes, framing around panels |
| [autk-plot](../../autk-plot/src/index.ts) | 5 live consumers, 7 custom plots in 3 apps | Built-in charts, selection and hover, brush events, registration, transform provenance | Data-to-screen replay, dimension activation, specialized scientific marks |
| [autk-ui](../../autk-ui/src/index.ts) | 5 use state and URLs, 3 directly import DOM controls | Field codecs, history binding, linked values, request guards, optional controls | Geometry serialization, app state policy, scheduling and cleanup |
| [autk-compute](../../autk-compute/src/index.ts) | 1 live analysis, 1 reference path | GPU dispatch and sampled rendering | Exact per-object coverage, depth resources, sampling and accrual policy |
| [autk](../../autk/src/index.ts) | 0 direct consumers | A namespace entry point to the six packages | The demos provide no basis for attributing a runtime or authoring benefit to this import style |

The [case catalog](../../usecases/src/index.ts) calls the MapPLUTO application **Urban Chronicles**. The [earlier study](PAPER-APPS.md) contains paper references, dataset sizes, build comparisons and runtime checks. This report evaluates each app independently and uses recurring work to decide what belongs in Autark.

The design reports identify who owns each finding and distinguish existing API behavior from proposed features. The DuckDB preview failure is in demo deployment configuration. [Classification and report index](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications)

## Measured use

Two complementary static measures show where the packages touch app code. Each package cell is **files importing runtime values / resolved method call sites**. A single importer can hide much of the implementation. For example, Urbane has one map importer with 71 map method sites. A single operation can also do substantial work. Shadows calls the core mesh builder once.

| App | TS files / lines | Core | DB | Map | Plot | UI | Compute | Custom plots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| TaxiVis | 18 / 2,891 | 7 / 21 | 2 / 7 | 3 / 32 | 1 / 4 | 4 / 20 | 0 / 0 | 2 |
| Urbane | 12 / 2,100 | 6 / 5 | 1 / 21 | 1 / 71 | 1 / 8 | 1 / 11 | 2 / 3 | 0 |
| Urban Pulse | 12 / 3,998 | 3 / 12 | 1 / 0¹ | 1 / 33 | 3 / 16 | 2 / 19 | 0 / 0 | 2 |
| Urban Chronicles | 11 / 4,302 | 3 / 21 | 1 / 5 | 1 / 30 | 6 / 16 | 5 / 28 | 0 / 0 | 3 |
| Shadows | 26 / 4,885 | 9 / 4 | 1 / 15 | 1 / 52 | 1 / 4 | 1 / 26 | 1 / 1² | 0 |
| **Total** | **79 / 18,176** | **28 / 63** | **6 / 48** | **7 / 218** | **12 / 48** | **13 / 104** | **3 / 4** | **7** |

¹ Pulse makes ten calls through its local structural DB adapter, including two workspace switches. These sites are counted separately. ² Shadows' single compute call is in its instant-ray reference.

- **49 of 79 files** import a runtime value from at least one package. A 50th, TaxiVis' [engine](../../usecases/src/taxivis/engine.ts), calls a DB received through state. The [file inventory](PAPER-APP-API.md) includes all 79 files and the three shared helpers. The latter add 368 lines outside these totals.
- **485 method sites** resolve to named Autark class or interface declarations. The declaring package gets the count. For instance, listening to a map event through the core event emitter counts under core. Constructors, functions such as `selectionSql`, callbacks and types are outside this metric. UI includes the DOM subpath. Dynamic imports count. App-local reference and experimental paths count even when the live page bypasses them.
- **218 of 485 sites** belong to map. This signals a large surface for compatibility testing. It does not rank package value. Core free functions and custom plot registrations are particularly underrepresented by method counts.
- Source sizes below group whole TS files once by primary role, including comments, blank lines and domain logic. They locate work for inspection. They cannot establish hours saved, removable lines, or fidelity to a paper. CSS, HTML, shaders, tests, data preparation and the library implementations are outside these totals.

## Application studies

### TaxiVis

[Source inventory](PAPER-APP-API.md#taxivis) · [Paper and dataset context](PAPER-APPS.md#taxivis)

**Follow a directed trip query.** Drawing a place or flow changes a named selection. The app maps that selection to pickup and drop-off fields and prepares membership tables. Each view asks a slightly different question of the same DB. The distinction between a highlighted sample and the population used in a query is critical here.

| Step | Autark contribution | App responsibility and implication |
| --- | --- | --- |
| Load and start | [main.ts](../../usecases/src/taxivis/main.ts) uses `AutkDb.init`, `loadCsv`, `loadGeojson` and `getLayer`. [analysis.ts](../../usecases/src/taxivis/analysis.ts) creates and destroys maps and guards refreshes with `Latest`. | Share one database across two analyses. Validate neighborhood codes and keep a code-to-feature lookup and position-to-code accessor in [state.ts](../../usecases/src/taxivis/state.ts). Decide when to synchronize cameras. |
| Edit the question | [selection.ts](../../usecases/src/taxivis/selection.ts) uses core containment, `NamedSelection.addPlace`, `addFlow`, undo and map activation. [wire.ts](../../usecases/src/taxivis/wire.ts) consumes map events and selects tools. | Resolve a hit to a neighborhood or freehand region, decide endpoint roles and maintain the currently edited query. The native tool already supports directed selection. |
| Compile and reuse | [sql.ts](../../usecases/src/taxivis/sql.ts) combines `ringKey`, `regionPredicate` and `selectionSql`. DB executes the SQL. | [engine.ts](../../usecases/src/taxivis/engine.ts) caches polygon membership by ring and endpoint, builds view-specific filters, samples points and exports results. Recurring hours, duration expressions, overflow bins and endpoint density are local. |
| Display results | [mapview.ts](../../usecases/src/taxivis/mapview.ts) uses `setSkipped`, tooltip, color, thematic and raster updates. [autkplot.ts](../../usecases/src/taxivis/autkplot.ts) uses a scatterplot and registers histogram and line renderers. | Preserve query overlap, shaded time windows and missing values. Translate x and inverted y to normalized brush coordinates and turn inclusive histogram bins into edges. [Small multiples](../../usecases/src/taxivis/multiples.ts) draw on canvas. |
| Restore state | [Workspace controls](../../usecases/src/taxivis/workspace.ts) compose UI drawers, tabs and toggles. `choices`, `custom` and `bindUrl` handle the browser boundary. | [Link logic](../../usecases/src/taxivis/link.ts) and [URL validation](../../usecases/src/taxivis/urlstate.ts) reconstruct places and flows, restore options and validate references. A generic numeric array codec alone cannot validate a query graph. |

**Where the 2,891 lines go.** SQL, engine and projection take 462. Selection, state, links and URL parsing take 499. Map, plots and multiples take 605. Panels, time controls, workspace and wiring take 688. Startup, analysis, config and data take 637.

**What would simplify this app most.** In `requestSnapshot`, the histogram excludes its own filter, the scatter excludes its own filter, the time series preserves context and the focused view combines filters. Preserve that policy. Let DB compile the individual typed predicates and let plot restore their data ranges. The region cache also needs a disposal strategy. The pair caches each cap entries at 64 while the region promise map has no equivalent bound. A generic eviction policy could drop a table still used by a second analysis. Test two simultaneous readers before introducing managed eviction.

### Urbane

[Source inventory](PAPER-APP-API.md#urbane) · [Paper and metrics](PAPER-APPS.md#urbane)

**Follow one site from city overview to a replacement proposal.** Urbane uses all six individual packages in live analysis. A table selection becomes a stable building ID before the displayed subset changes. The proposed geometry then drives both a new scene and comparisons against the baseline.

| Step | Autark contribution | App responsibility and implication |
| --- | --- | --- |
| Prepare indicators | [data.ts](../../usecases/src/urbane/data.ts) uses `loadOsm`, CSV and GeoJSON loaders, six `spatialQuery` sites, `updateTable` and layer extraction. | [CSV parsing](../../usecases/src/urbane/csv-indicators.ts) validates user fields. Joins on copied roots preserve original layers. The app reports match coverage and removes scratch layers in reverse order after success or failure. |
| Score and sample | [compute.ts](../../usecases/src/urbane/compute.ts) supplies data to `ComputeGpgpu.run` and `ComputeRender.run`. Core supplies an origin and transforms. | The [score shader](../../usecases/src/urbane/shaders/score.wgsl), field normalization, inversion and weighting define the score. [Road segmentation](../../usecases/src/urbane/roads.ts) uses a local UTM grid. The app chooses viewpoints, resolution and field of view. |
| Coordinate the views | [plot.ts](../../usecases/src/urbane/plot.ts) uses built-in table and parallel coordinates with click, brush and `setSelection`. [map.ts](../../usecases/src/urbane/map.ts) handles layers and a `RegionDrawer` for proposal footprints. | The same positions work within a level. [app.ts](../../usecases/src/urbane/app.ts) resolves building and road keys when changing context. Axis recoloring reaches into a plotted SVG label and reads D3's private `__data__`. |
| Evaluate a design | [impact.ts](../../usecases/src/urbane/impact.ts) uses building normalization, centroid, bounds and sampled rendering. [Sky impact](../../usecases/src/urbane/sky-impact.ts) reuses core transforms and a full-scene baseline. | The app reinterprets height tags, picks the main footprint, builds a proposal with [shared massing code](../../usecases/src/shared/building-massing.ts), and decides which differences matter. A view with any hit and the fraction of pixels covered measure different effects. |
| Manage the workspace | [ui.ts](../../usecases/src/urbane/ui.ts) uses UI choices, flags, URL binding and the camera codec. | The app binds controls and manages panels, weighting and scenario edits. The link preserves view choices such as mode and thematic field. It cannot reconstruct the uploaded CSV, weights and proposal by itself. |

**Where the 2,100 lines go.** Data and CSV handling take 267. Compute, impact, roads and sky analysis take 438. Map and plots take 331. UI takes 577. App, entry and config take 487. The small scoring shader is additional. The general GPU pipeline lets the author focus on how to score, while the edit and comparison state remains substantial.

**What would simplify this app most.** Reuse core's actual height rules and make the radius basis explicit in DB. Expose a plot event for axis activation. Investigate object coverage separately. A hit flag cannot recover projected area after rendering. Scoring defaults belong in the app, including the decision about whether a missing inverted field should contribute a positive value.

### Urban Pulse

[Source inventory](PAPER-APP-API.md#urban-pulse) · [Paper and dataset context](PAPER-APPS.md#urban-pulse)

**Follow two interactions that look similar on screen.** Selecting a region changes the reference pulses for a similarity search. Clicking an hour changes event density in two cities. The first uses precomputed pulse records and browser logic. The second invokes spatial processing in Autark.

| Step | Autark contribution | App responsibility and implication |
| --- | --- | --- |
| Prepare observations | The DB accepts CSV and GeoJSON. Core can test point containment against geometry. | The [Python and TTK pipeline](../../usecases/scripts/urban_pulse_python/README.md) derives scalar fields, topology, groups, beats and ranks. [data.ts](../../usecases/src/urban-pulse/data.ts) validates records and derives calendar bins. The browser sees 190 pulses from 903,477 source events. |
| Select and compare | [map.ts](../../usecases/src/urban-pulse/map.ts) creates named selections, uses native drawing and updates hover and skipped features. [app.ts](../../usecases/src/urban-pulse/app.ts) uses core geometry and UI `linked` for hover. | [IndexLookup](../../usecases/src/urban-pulse/selection.ts) translates renderer positions to city-qualified IDs. A cleared candidate brush admits all candidates. An active brush with no hits admits none. [Similarity](../../usecases/src/urban-pulse/similarity.ts) handles missing resolutions and selects the nearest eligible reference. |
| Show ranks and beats | [plot.ts](../../usecases/src/urban-pulse/plot.ts) listens for plot events and restores hover, selection and rectangles. Registered [beat](../../usecases/src/urban-pulse/beat-plot.ts) and [similarity](../../usecases/src/urban-pulse/similarity-plot.ts) views reuse the plot host. | Preserve filters and selected IDs when the ranking or result collection changes. A normalized box can survive resizing. Reordering requires an ID lookup. Binary beats, significant maxima and time labels carry research-specific meaning. |
| Recompute density | [heatmap.ts](../../usecases/src/urban-pulse/heatmap.ts) switches DB workspaces, filters events with `rawQuery`, calls `buildHeatmap` and obtains the raster with `getRaster`. Map uses `updateRaster` and `setLayerOrder`. | Serialize workspace changes, track the old output layer, replace pending bin requests and coordinate a common color domain. The 128 × 128 grid and smoothing are configurable. The nominal 650 radius is in workspace coordinates. |
| Restore and dispose | [ui.ts](../../usecases/src/urban-pulse/ui.ts) uses choices, numeric lists, defaults and custom codecs. | Encode regions, independent camera states, filter boxes and IDs. [main.ts](../../usecases/src/urban-pulse/main.ts) arranges teardown. Two cities share an execution resource but have independent interaction state. |

**Where the 3,998 lines go.** Data and config take 638. Heatmap management takes 327. Selection and similarity take 336. Three plot files take 1,038, including 572 for beats. Map takes 279. App, UI and entry take 1,380.

**What would simplify this app most.** Extract the bidirectional lookup first. Then isolate the two async concerns. One DB operation must keep the same active workspace from filtering through raster retrieval. Within a view, requests A, B, C arriving while A runs should execute A and C and only publish C. A UI ticket can suppress an obsolete result but cannot keep another operation from changing the DB schema. Keep similarity, time semantics and beat rendering with the app.

### Urban Chronicles (PLUTO)

[Source inventory](PAPER-APP-API.md#urban-chronicles) · [Paper and dataset context](PAPER-APPS.md#urban-chronicles)

**Follow an area selection down to a lot history.** The overview renders without starting the spatial DB. A user can navigate by year, filter locations using lot-level conditions, and inspect successive parcel footprints. Each level has different units of identity and aggregation.

| Step | Autark contribution | App responsibility and implication |
| --- | --- | --- |
| Start with summaries | [data.ts](../../usecases/src/urban-chronicles/data.ts) wraps a dynamic `AutkDb` import in UI `Opening`. [main.ts](../../usecases/src/urban-chronicles/main.ts) uses `Latest`, URL state, drawers, panels and progress controls. | [Preparation](../../usecases/scripts/urban_chronicles/prepare.py) partitions observations and geometry. The app fetches a manifest, boundaries and summaries first and chooses Parquet partitions and geometry shards on demand. |
| Share visual encoding | [color.ts](../../usecases/src/urban-chronicles/color.ts) builds core color scales for the map and matrix. [map.ts](../../usecases/src/urban-chronicles/map.ts) handles picking, tooltips, selection, hover and thematic updates. | Choose the comparison baseline, interpret missing observations and translate row identities. Custom camera math frames a location in the visible area around panels. |
| Query lots | [lot-filter-plots.ts](../../usecases/src/urban-chronicles/lot-filter-plots.ts) uses built-in plot interaction and UI buttons. DB executes filtered SQL. | [lot-filter-model.ts](../../usecases/src/urban-chronicles/lot-filter-model.ts) validates attribute ranges, categories, condition IDs, parentheses and AND/OR/NOT. Scatter draws up to 4,000 rows ordered by BBL hash. Predicates apply to the full eligible population. Matching a lot retains the location's original aggregate. |
| Rebuild the filter UI | Plot accepts pixels or normalized extents and saved selection IDs. | Histogram restoration reads `rect.autkMark` bounds. Scatter restoration reconstructs D3 symlog scales, including constants and y inversion. Both require knowledge of chart internals that plot already uses to draw. |
| Explore time and lineage | [Matrix](../../usecases/src/urban-chronicles/matrix-plot.ts) and [footprint history](../../usecases/src/urban-chronicles/parcel-history-plot.ts) each register a plot and a transform with source provenance. [Lineage timeline](../../usecases/src/urban-chronicles/lineage-timeline.ts) registers another plot. | [Matrix navigation](../../usecases/src/urban-chronicles/matrix.ts) manages pagination, selection and focus. The app assigns row, lot, year and geometry identities. SQL infers continuity from matching geometry or a threshold on overlap. That inference remains a domain decision. |

**Where the 4,302 lines go.** Entry and coordination take 1,537. Map and color take 496. Data and parcel history logic take 410. Filter model and plots take 708. Matrix interaction and drawing take 692. Timeline and parcel history rendering take 459.

**What would simplify this app most.** Move data-range replay behind the plot API, then factor the typed predicate compiler out of the lot filter. Retain the local expression editor and aggregate policy. A mixed block containing one matching and one excluded lot is the essential regression test. Identity indexing must distinguish a lot-year from a geometry version. A single permanent parcel key would erase information. The existing [heatmatrix](../../autk-plot/src/plots/heatmatrix.ts) covers ordinary bins. A general paged matrix deserves a second consumer before expanding its API.

**Evidence of a concrete benefit.** In an in-memory Vite comparison, making DB eager increased the initial page from 350,375 to 493,240 gzip bytes. The existing modular boundary defers 139.5 KiB of JS. That is a measured loading benefit of import timing. It says nothing about authoring time or the cost once detail opens.

### Shadows

[Source inventory](PAPER-APP-API.md#shadows) · [Paper and execution paths](PAPER-APPS.md#shadows)

**Follow a proposal through the live analysis.** The app starts with OSM layers and ends with ground rasters, building themes and monthly charts. Reusing the geometry pipeline leaves a substantial research engine between these two points.

| Step | Autark contribution | App responsibility and implication |
| --- | --- | --- |
| Acquire and prepare | [data.ts](../../usecases/src/shadows/data.ts) loads OSM through DB. [app.ts](../../usecases/src/shadows/app.ts) reads layer metadata and workspace configuration. [scene.ts](../../usecases/src/shadows/engine/scene.ts) uses core reprojection, origin and `TriangulatorBuildings.buildMesh`. | [heights.ts](../../usecases/src/shadows/engine/heights.ts) interprets part heights before meshing and deterministically estimates invalid or absent ones. [scenarios.ts](../../usecases/src/shadows/engine/scenarios.ts) applies additions, removals and replacements. |
| Compute live shade | The mesh is the key reusable input. [area.ts](../../usecases/src/shadows/engine/area.ts) calls [custom depth rendering](../../usecases/src/shadows/engine/depth.ts) in both clustered and unclustered paths. | [Time](../../usecases/src/shadows/engine/time.ts), [direction grouping](../../usecases/src/shadows/engine/direction-graph.ts), receiver placement, bias, duration and invalidation belong to the analysis. [Attribution](../../usecases/src/shadows/engine/attribution.ts) uses CPU logic to assign overlapping or nearest-caster credit. |
| Validate alternatives | [instant.ts](../../usecases/src/shadows/engine/instant.ts) runs its shader through `ComputeGpgpu`. | That path supplies a comparison. The experimental [forward](../../usecases/src/shadows/engine/forward.ts) and [inverse](../../usecases/src/shadows/engine/inverse.ts) implementations also have separate tests. Counting all three as live computation would overstate toolkit coverage. |
| Inspect a result | [map.ts](../../usecases/src/shadows/map.ts) uses `RegionDrawer` for area and footprint input, raster replacement, thematic updates and layer selection. [charts.ts](../../usecases/src/shadows/charts.ts) uses built-in bar charts. | Map a source ID back to the current building layer after edits. Maintain distinct modes and color domains for absolute and signed changes. Rebuild the monthly bars when their configurations change. |
| Restore and rerun | [ui.ts](../../usecases/src/shadows/ui.ts) uses UI date and integer codecs, `dateInput`, URL binding and five `Latest.start` sites. | Serialize the polygon and edit sequence, map local wall time to instants, track scenario revisions and decide which cached results remain valid after edits. |

**Where the 4,885 lines go.** The 19 engine modules take 2,874 lines, about 59% of all TS here. App, config, UI and entry take 1,686. Map and charts take 301. DB loading takes 24. The [shaders](../../usecases/src/shadows/shaders) add 409 WGSL lines, of which 18 are the live depth shader, 27 the instant reference and 364 the forward and inverse experiments. The engine count includes those experiments' TS wrappers.

**What would simplify this app most.** Share height resolution with the triangulator first. The live depth routine requests a device and builds pipelines for each nontrivial direction, then destroys the device. Measure device setup, uploads, GPU time and readback independently before adding a compute session. The existing [device manager](../../autk-compute/src/device-manager.ts) is a starting point. The gross and continuous duration definitions, temporal approximation, credit rules and missing-height policy should remain explicit choices in Shadows.

## Recurring work

The counts below distinguish independent implementations from a single helper with several callers. **Local** means that an app supplies a recurring behavior. **Shared** means the demos already reuse a helper outside the packages. **Adopt** means an existing public capability deserves a trial. A dash means the study did not identify that specific use.

| Responsibility | TaxiVis | Urbane | Pulse | Chronicles | Shadows | Interpretation |
| --- | --- | --- | --- | --- | --- | --- |
| Stable key ↔ current position | Neighborhood | Site and road | Pulse ID | Row and lot | Building | 5 local mappings, different keys |
| Versioned camera URL | Shared | Shared | Shared | Shared | Shared | 1 helper, 5 consumers |
| Shape in URL | Places and flows | – | Ring list | – | Region and edit | 3 local formats |
| Restore brush | Linear, bins | – | Box and IDs | Symlog, bands | – | 3 consumers of existing replay, 2 reconstruct scales or edges |
| Attribute filter to SQL | Range and bin | – | – | Boolean tree | – | 2 local compilers for interactive predicates |
| Own transient DB output | Reused tables | Scratch copies | Bin and raster | – | – | 3 lifetimes, only 2 short-lived |
| Explicit proximity radius | – | Joins | Heatmap | – | – | 2 callers relying on workspace units |
| Read effective building heights | – | Local | – | – | Local | 2 app paths plus shared base-height logic |
| Design a massing model | – | Shared | – | – | Shared | 1 geometry and editor module, 2 consumers |
| Manage changing raster | Density | – | Density | – | Shade | 3 use existing map updates |
| Keep stale work off screen | Latest | Busy and revision | Queue and sequence | Latest | Latest and revision | 5 concerns, 1 explicit pending-bin queue |
| Calendar conversion | Wall-clock recurrence | – | UTC bins | Annual releases | Zoned instants | 3 clock implementations, 1 categorical year axis |
| Loading and error feedback | UI DOM | Shared | Shared | UI DOM | Shared | Adopt existing controls where they fit |
| Register scientific plots | 2 | – | 2 | 3 | – | 7 extensions, 2 custom transforms in Chronicles |

### Where the public contracts stop

**Identity.** [Map](../../autk-map/src/map.ts) accepts numeric positions for selection, hover and skipped features. [Plot events](../../autk-plot/src/types-events.ts) preserve source indices and optional shares through transforms. [UI linked values](../../autk-ui/src/selection.ts) can already carry a string key and suppress echoes. None of these decides which field identifies a feature in a new collection. Compare [TaxiVis' neighborhood codes](../../usecases/src/taxivis/main.ts#L85), [Urbane's site lookup](../../usecases/src/urbane/app.ts#L262), [Pulse's two-way lookup](../../usecases/src/urban-pulse/selection.ts#L10), [Chronicles' reverse search](../../usecases/src/urban-chronicles/map.ts#L365) and [Shadows' source lookup](../../usecases/src/shadows/map.ts#L145). The repeated mechanism is a reversible mapping. The meaning and lifetime of the key belong to the caller.

**Brush replay.** [BrushExtent](../../autk-plot/src/types-events.ts#L60) already reports numeric ranges or ordered category keys when a scale is available. [setBrushExtent](../../autk-plot/src/plot-base-interactive.ts#L326) repositions a brush using normalized or pixel bounds. A separate `setSelection` clears the brush. [TaxiVis](../../usecases/src/taxivis/autkplot.ts#L77) computes normalized positions. [Chronicles](../../usecases/src/urban-chronicles/lot-filter-plots.ts#L297) reads SVG bars and [rebuilds scales](../../usecases/src/urban-chronicles/lot-filter-plots.ts#L398). [Pulse](../../usecases/src/urban-pulse/plot.ts#L350) already passes saved IDs with its normalized box. The missing operation is projecting a data extent through the current plot's scales. Preserve the box path for apps that intend a screen-relative selection.

**Building semantics.** Core exports `normalizeBuildingFeature`. Internally, [getBuildingParts](../../autk-core/src/building-feature.ts#L57) resolves inherited attributes and part overrides as groups. [TriangulatorBuildings](../../autk-core/src/triangulator-buildings.ts#L139) privately converts tags into wall base and top. [Urbane](../../usecases/src/urbane/impact.ts#L37), [Shadows](../../usecases/src/shadows/engine/heights.ts#L9) and the [shared base calculation](../../usecases/src/shared/building-massing.ts#L39) repeat parts of that logic, including 3.4 meters per level. For example, Urbane multiplies a selected negative `min_level` directly. The triangulator checks that it is nonnegative before using that branch. Whether a particular scene contains such a feature is unmeasured. Sharing a pure resolver would prevent this class of divergence.

**Distance.** The DB's [NearConfig](../../autk-db/src/use-cases/spatial-join/interfaces.ts#L21) explicitly uses workspace CRS units. [Spatial SQL](../../autk-db/src/use-cases/spatial-join/queries.ts#L577) passes the value to the distance predicate and [heatmap generation](../../autk-db/src/use-cases/build-heatmap/use-case.ts) forwards the same configuration. [Urbane](../../usecases/src/urbane/data.ts#L98) passes a default of 300 while [road sky analysis](../../usecases/src/urbane/sky-impact.ts) measures in UTM zone 18N. Pulse passes [nearDistanceMeters](../../usecases/public/data/urban-pulse/manifest.json) as [650 workspace units](../../usecases/src/urban-pulse/heatmap.ts#L226). Treat that label as a projected radius in this checkout.

| Example at longitude −73.9712, latitude 40.7831 | Offset east in default EPSG:3395 | Endpoint separation after conversion to EPSG:32618 |
| --- | ---: | ---: |
| Urbane default | 300 | 227.4 m |
| Pulse configuration | 650 | 492.7 m |

The [study script](../../usecases/scripts/study-paper-apps.mjs) converts the starting point and offset endpoint using core and computes Euclidean distance on the UTM grid. This local example illustrates projection scale in Manhattan. It measures grid separation only. The actual query results depend on geometry, centroid policy and density. An app can already [set the workspace CRS](../../autk-db/src/db.ts) before loading data. A distinct measurement CRS matters when the display and storage must stay in the original projection. A silent change to the default would invalidate comparisons with prior results.

**SQL scope.** [DB selection SQL](../../autk-db/src/selection-sql.ts) already compiles named spatial selections. [Plot filters](../../autk-plot/src/api.ts) operate on plot data. [TaxiVis](../../usecases/src/taxivis/engine.ts#L77) and [Chronicles](../../usecases/src/urban-chronicles/lot-filter-model.ts#L42) need attribute predicates that also run against unplotted rows. The common unit is a validated predicate over allowed fields with explicit bounds and null handling. The decision to omit a chart's own filter or retain a parent location's aggregate belongs outside the compiler.

**Lifetime and cancellation.** [Latest and Opening](../../autk-ui/src/latest.ts) address freshness and shared initialization. A signal only stops an operation that honors it. [RawQueryParams](../../autk-db/src/use-cases/raw-query/interfaces.ts) has no abort signal. [Urbane](../../usecases/src/urbane/data.ts#L122) needs cleanup even on errors. [Pulse](../../usecases/src/urban-pulse/heatmap.ts#L198) needs ordered workspace access. [TaxiVis](../../usecases/src/taxivis/engine.ts#L54) deliberately keeps results alive for another query. A global cache or a single “cancel previous” switch would conflate these lifetimes.

## Library roadmap

Ranking uses three criteria in order. Can a mismatch silently change results? Do independent apps implement the same rule? Can the library expose a small contract while leaving scientific choices explicit? The names below are proposals. No proposed APIs have been added.

### First implementation candidates

| Order and owner | Smallest useful addition | Local work it could replace | Acceptance test before release |
| --- | --- | --- | --- |
| **1 · core** | A generic immutable `featureIndex(rows, keyOf)` with `keyAt`, `indexOf` and batch conversion. Reject duplicate keys by default and expose missing keys. Create a new index with each collection. | Pulse's lookup class, repeated searches in Chronicles and Shadows, code and site mapping in TaxiVis and Urbane. Preserve map and plot numeric APIs. | Pick row zero, reorder, filter, replace and restore the same key. Cover missing keys, duplicate keys, numeric zero versus string zero, a renamed layer, and two cities with the same local ID. |
| **2 · plot** | A silent `setDataBrush` using existing axis extent types, the active scales, an optional dimension and saved IDs. Expose support explicitly for registered plots. | TaxiVis' linear and inverted-axis arithmetic, Chronicles' SVG inspection and symlog reconstruction. Pulse retains normalized replay where appropriate. | Emit, serialize, resize, change domain and replay. Check y reversal, symlog constants, inclusive end bins, a cleared brush versus zero matches and absence of echo events. Report unsupported disjoint categories instead of drawing a wider selection. |
| **3 · core** | Expose effective parts and a pure height resolver reused inside triangulation. Return base, top, source tags and a missing or invalid reason. | The overlapping tag precedence and floor conversion in two analyses and one shared helper. | Compare resolved walls with mesh vertices on fixtures with inherited height, part-level override, conflicting units, negative minimum level, explicit zero and absent height. Preserve fallback behavior and test consumers of core. |
| **4 · DB and core** | Document projected distance now. Prototype opt-in `measurementCrs` for proximity operations, with explicit units and the original workspace as default. Reuse core transforms and validate the CRS. | Per-caller choices between a separate projected layer, custom metric conversion and a workspace-unit approximation. | For NYC and San Francisco, compare just-inside and just-outside points to a reference join in a suitable local CRS. Check centroid and full-geometry modes, heatmap counts, unchanged legacy output and query plans. |

**Suggested pilots.** Start with Pulse's isolated lookup and verify the same primitive against a paged Chronicles matrix. For brush replay use Chronicles' symlog plot and TaxiVis' histogram as independent tests. For heights, lock down the existing triangulator behavior before switching either analysis. For distances, compare the explicit CRS prototype with a separately loaded local workspace and record changed memberships before asking users to opt in.

### Next candidates after the first pilots

| Owner and evidence | Proposed scope | What must remain stable |
| --- | --- | --- |
| **UI and core** · 5 camera consumers, 3 geometry formats | Promote the [79-line camera codec](../../usecases/src/shared/camera-param.ts) to an optional adapter or publish it as a supported example. Factor ring validation and configurable precision out of local codecs. Keep UI's base entry DOM-free. | Round-trip perspective and orthographic snapshots, old six- and nine-number links, invalid poses and invalid coordinates. Preserve existing link formats and application-specific origin, flow, edit and history policies. |
| **DB** · 2 independent attribute compilers | Start with a typed range, membership and Boolean expression model and an allowlisted field mapping to SQL. Support open and closed endpoints and an explicit null policy. Move the model to core only if a second execution backend needs it. | Compare exact IDs with current SQL for nulls under NOT, quoted categories, boundary bins, overflow, invalid fields and nested conditions. Include unsampled rows. Keep expression text parsing and filter scope local. |
| **DB** · 2 temporary workflows and 1 longer-lived cache | Provide scoped scratch outputs with collision-free names and cleanup on failure. Separately prototype serialized `withWorkspace` access on a single connection for Pulse. | Interleave two cities and inject failures after creating a layer. Verify the selected schema, retained baseline tables, cleanup, subsequent successful requests and concurrent readers. Never evict live TaxiVis tables implicitly. |
| **Plot** · 1 direct dependency on private markup | Emit a typed axis-activation event carrying the dimension key for pointer and keyboard actions. | Urbane can recolor after resize without querying `.autkAxisLabels` or D3's `__data__`. Check duplicate display labels and event cleanup. |
| **Map** · 1 substantial framing implementation | Extend [fitBounds options](../../autk-map/src/api.ts#L102) with optional pixel insets. [Chronicles](../../usecases/src/urban-chronicles/map.ts#L263) currently adjusts framing and camera placement itself. | Fit the same bounds with left and right drawers, changed aspect ratio and roof height. Zero insets retain current behavior. Keep animation timing local. |
| **Compute** · 1 demonstrated metric gap | Offer opt-in visible pixel counts and a defined denominator for object aggregation. The [current shader](../../autk-compute/src/shaders/render-count.wgsl) records binary object hits. Preserve the existing hit ratio. | Render two walls with equal hit frequency and different projected area, plus a fully occluded wall. Compare to reference pixel counts at multiple resolutions and report memory overhead. |

### Adopt, measure or defer

- **Map layer changes.** Urbane has 22 `updateRenderInfo` sites and 14 `draw` sites. Shadows has 14 and 13 respectively. These are source locations. Instrument draws during a single mode switch before considering a batched update API. Test selection clearing, skipped features, tooltips and layer ordering. Native selection controls and `RegionDrawer` already support the observed drawing interactions.
- **UI feedback and cleanup.** Urbane, Pulse and Shadows use [one local feedback helper](../../usecases/src/shared/ui.ts). Compare its behavior with [loadingOverlay, progressBanner and errorToast](../../autk-ui/src/dom.ts). Test existing controls, error recovery and teardown before adding another widget. TaxiVis, Pulse and Chronicles already register page-hide cleanup.
- **Plot extensions.** Exercise the existing [plot and transform checks](../../autk-plot/src/index.ts) on the seven registrations. Try [updateCollection](../../autk-plot/src/plot.ts#L171) when only the data changes. A changed dimension set or chart geometry is a separate case. Keep the beat viewer, parcel chronology and trip comparison marks as extensions until a second use requires the same visual semantics.
- **UI scheduling.** Publish a queue example for Pulse's one-active, one-pending case. Promote it once a second workflow needs the same behavior. Test delayed completion, disposal and recovery from a rejected request. Keep DB serialization separate.
- **Core time handling.** [TaxiVis](../../usecases/src/taxivis/timecard.ts) uses recurring civil hours, [Pulse](../../usecases/src/urban-pulse/data.ts#L419) bins events in an explicit time zone and [Shadows](../../usecases/src/shadows/engine/time.ts) resolves civil times including daylight-saving transitions. Start with fixtures for skipped and repeated hours, midnight and half-open windows. Only extract named-zone binning or conversion if the same rules apply. Calendar years in PLUTO describe dataset releases.
- **Compute lifecycle.** First try subclassing the already exported [GpuPipeline](../../autk-compute/src/compute-pipeline.ts) with protected shared-device and buffer helpers. Benchmark identical scenes before a public depth session. Test device loss, disposal ownership, unchanged classifications and invalidation after edits. Keep direction clustering and attribution in Shadows.
- **Umbrella package.** Add a consumer smoke test for representative imports through [autk](../../autk/src/index.ts) and individual packages. Compare type resolution, runtime exports, bundling and lazy imports. With zero direct consumers here, the study offers no reason to expand the umbrella API independently.
- **Deployment.** The [production check](PAPER-APPS.md#production-startup-in-chrome) found three callers relying on the default worker location and two passing a different base path. A temporary route restored the three failures. Standardize asset emission or DB initialization in the example workspace and test the built pages under a nested base URL. Existing `assetBaseUrl` support makes this a packaging and documentation issue.

## How to measure the payoff

The strongest current evidence is an end-to-end capability trace and a set of identifiable local workarounds. A quantitative study of development effort needs a second implementation of a matched task. The following trials can be run independently on the current and proposed package versions.

| Task | Correctness gate | Developer effort and runtime measures |
| --- | --- | --- |
| Restore a selection after reordering and replacing data | Identical domain keys, no echo, cleared and empty states distinct | Count lookup functions and conversion sites removed. Measure lookup latency and memory at several collection sizes. |
| Reopen a saved filter at a different chart size | Same predicate and matching row IDs, correct visual extent | Count app-owned scale calculations and private DOM reads. Record time to implement and test a new scale type. |
| Load and edit a multipart building | Identical resolved wall elevations or an explicitly reviewed correction | Count independent tag parsers. Track invalid and estimated parts separately and compare mesh output. |
| Change an indicator radius or density bin | Same mode reproduces previous results. Explicit local CRS agrees with a local reference. | Record affected IDs, cold and warm query latency, peak scratch tables and memory, including failed runs. |
| Evaluate an urban proposal | Hold geometry, viewpoints, sampling and resolution fixed. Separate object hits, pixel coverage and depth classifications. | Report setup, upload, execution and readback time, device allocations and peak memory separately. |

For each pilot, retain the original fixture and tests, compare the smallest consumer change against the same revision, and record library code added alongside app code removed. Include migration and documentation effort. For timing, use the same browser, hardware and dataset hash, report repetitions and p50/p95, and separate cold from warm trials. A reduction in app lines alone can hide work transferred to the package. To claim faster authoring, time comparable implementation tasks with multiple developers and alternate which version they try first.

### Reproduction and limits

Run from the repository root after installing dependencies and building the libraries. The first script invocation emits JSON with line numbers, runtime importers, method sites, the projection example and the controlled in-memory Vite builds. The second produces the linked appendix from TypeScript alone.

```sh
make build
node usecases/scripts/study-paper-apps.mjs > /tmp/autark-usage.json
node usecases/scripts/study-paper-apps.mjs --markdown > /tmp/autark-api.md
diff -u .doc/next/PAPER-APP-API.md /tmp/autark-api.md
```

The [script](../../usecases/scripts/study-paper-apps.mjs) uses TypeScript to drop type-only references and resolve calls against workspace declarations. The method columns count sites, including multiple calls on one line. Calls through local wrappers can be invisible to declaration-based attribution. Shared helpers are listed separately. The build controls deliberately check exact import expressions and fail if those expressions change. App descriptions and proposed extractions are source review judgments.

The [earlier verification record](PAPER-APPS.md#verification) includes the passing workspace tests, the three production preview path failures and the failing road-highlight fixture. Those checks establish context for the audited revision. Neither the proposed APIs nor their acceptance tests are implemented here. The study makes no estimate of percentage effort saved, full paper replication or scientific accuracy beyond the recorded checks.
