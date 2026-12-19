# What Autark contributes to five paper-based applications

This study records the audited revision. The demos now share a DuckDB asset directory and Urban Chronicles starts DuckDB at page load. [Deployment update](01-PACKAGE-FOUNDATION.md)

Engineering study of [revision 2a8321ff](https://github.com/urban-toolkit/autark/tree/2a8321ff87bf6aa4cfcaa07ca2d449604acced3c) · December 16, 2026 · Workspace sources and locally built packages

[Findings](#findings) · [Measurements](#measurements) · [Application studies](#application-studies) · [Integration priorities](#integration-priorities) · [Verification](#verification)

## Findings

**Restore production startup first.** Three of five demos failed to load the DuckDB worker in the local production preview. A temporary path rewrite restored all three. The [startup comparison](#production-startup-in-chrome) explains why passing component tests missed this problem.

**Best new features.** Let users carry a region and time window between TaxiVis and Urban Pulse, and carry a hypothetical parcel design from Chronicles to Urbane and Shadows. [Two experiments](#two-working-experiments-across-the-five-apps) verified the underlying selection and geometry operations on bundled data. Both features can start with the current public APIs and shared code.

**Autark's most reusable contribution is the path from a spatial question to coordinated views.** All five systems use core geometry or color operations, browser data access, a WebGPU map, plots, and URL-backed state. TaxiVis goes furthest in making the question itself reusable. One editable selection travels from a drawing gesture to a database predicate. Urbane goes furthest in using the toolkit for the scientific computation. Urban Pulse and Urban Chronicles demonstrate how much analysis can remain outside the browser while preserving interactive exploration. Shadows exposes the boundary of the current compute API.

The [catalog](../../usecases/src/index.ts) identifies PLUTO as **Urban Chronicles**, the application built around annual MapPLUTO tax lots. The table describes the live workflows in source. See [verification](#verification) for what actually opened in a production preview.

| App | What the user can ask | What Autark supplies directly | What the app or preparation pipeline still decides |
| --- | --- | --- | --- |
| [TaxiVis](#taxivis) | Which trips went from A to B at recurring times? | Draw, edit and undo a selection, compile it to SQL, reuse a DB across views, link cameras and brush plots | Endpoint roles, recurrence, filter scope, sampling, cache and comparisons |
| [Urbane](#urbane) | How would this building change views and road exposure? | OSM geometry, spatial joins, weighted GPU computation, sampled rendering, coordinated tables and maps | Score policy, segmentation, viewpoint placement, proposal geometry and interpretation |
| [Urban Pulse](#urban-pulse) | Which locations in two cities have similar rhythms? | Two maps, workspace heatmaps, raster replacement, rank scatterplots and custom plot infrastructure | Offline topology, similarity distance, candidate rules and ordering of async requests |
| [Urban Chronicles](#urban-chronicles) | Which parcels changed, and which footprints may be related? | Deferred DB, SQL, map picking, color scales, registered transforms and plots, URL state | Partitioning, scope, change baselines, lot identity, overlap threshold and lineage |
| [Shadows](#shadows) | How much shadow would a proposal add, where and when? | PBF loading, metric geometry, triangulation, map overlays, monthly charts, cancellation and a GPU reference | Depth pass, direction clustering, attribution, height estimates and scenario comparisons |

### How the seven packages contribute

| Package | Direct evidence | Implication for the next release |
| --- | --- | --- |
| [autk-core](../../autk-core/src/index.ts) | All five import it. Shared contracts cover coordinate transformations, color domains, normalized buildings, meshes and selections. Map, DB, plot and compute also depend on core. | Treat stable identity, units and coordinate systems as shared contracts. Test consumers together when changing them. |
| [autk-db](../../autk-db/src/index.ts) | All five use it. OSM and joins dominate Urbane, heatmaps dominate Pulse, TaxiVis compiles selections, Chronicles uses raw SQL on Parquet and Shadows loads the scene. | First make deployment uniform. Then improve predicate reuse and working-set management. |
| [autk-map](../../autk-map/src/index.ts) | All five use interactive maps. TaxiVis and Pulse configure the native selection toolbar differently. Urbane and Shadows use the package's lower-level `RegionDrawer` for mode-specific construction or area tools. | Keep native drawing and picking. Add adapters for stable IDs and coordinated camera state before building new controls. |
| [autk-plot](../../autk-plot/src/index.ts) | All five use built-ins. Three also register seven custom plots. The host supports custom drawing and transform provenance. | Standardize repeated interactions such as data-space brushes, paging and keyboard focus. Keep one-off scientific marks extensible. |
| [autk-ui](../../autk-ui/src/index.ts) | All five bind URL state. Three import [DOM controls](../../autk-ui/src/dom.ts). Pulse uses `linked` for hover. TaxiVis, Chronicles and Shadows use `Latest`. Chronicles uses `Opening` to share DB initialization. | Add reusable camera serialization and request coalescing. Keep the base module independent of the DOM. |
| [autk-compute](../../autk-compute/src/index.ts) | Urbane uses both public pipelines in its analysis. Shadows imports `ComputeGpgpu` for a ray reference. Its live depth renderer uses WebGPU directly. | Start with per-object coverage, then evaluate a reusable depth pass. Map rendering alone tells us nothing about compute adoption. |
| [autk](../../autk/src/index.ts) | Zero direct imports. The umbrella package re-exports the six modules as namespaces. The [workspace](../../usecases/package.json) declares the six individually. | Test equivalent consumer examples through both import styles. These apps provide no evidence of a separate runtime gain from the umbrella. |

## Measurements

The inventory counts TypeScript files in each app directory after TypeScript removes type-only imports. The file and line totals include reference implementations, comments and blank lines, with trailing whitespace trimmed. Each package column counts distinct files importing runtime values, including dynamic imports. UI includes `/dom`. A file may contribute to several columns. Shared code, CSS, HTML, WGSL, tests and offline scripts are outside the five totals.

| App | TS files | Lines | Files importing Autark | Core | DB | Map | Plot | UI | Compute | Custom plots |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| TaxiVis | 18 | 2,891 | 12 | 7 | 2 | 3 | 1 | 4 | 0 | 2 |
| Urbane | 12 | 2,100 | 9 | 6 | 1 | 1 | 1 | 1 | 2 | 0 |
| Urban Pulse | 12 | 3,998 | 7 | 3 | 1 | 1 | 3 | 2 | 0 | 2 |
| Urban Chronicles | 11 | 4,302 | 9 | 3 | 1 | 1 | 6 | 5 | 0 | 3 |
| Shadows | 26 | 4,885 | 12 | 9 | 1 | 1 | 1 | 1 | 1 | 0 |
| **Total** | **79** | **18,176** | **49** | **28** | **6** | **7** | **12** | **13** | **3** | **7** |

The [shared directory](../../usecases/src/shared) adds three TS files and 368 lines. The camera codec reaches all five apps. The massing module reaches two. A single DB importer in Urbane performs most of the data preparation. Nine core importers in Shadows coexist with a bespoke engine. The counts identify where a change can propagate. They cannot estimate time saved, implementation quality or the percentage of a paper reproduced.

### Production JavaScript and two controlled build comparisons

The [measurement script](../../usecases/scripts/study-paper-apps.mjs) follows static imports from each HTML entry in the multi-page Vite build, counts each chunk once per page and sums its individually gzipped size. All five share **310.9 KiB** of identical initial chunks, including dependencies such as D3. This is a potential browser cache benefit across demos. The total includes third-party code and cannot be attributed to Autark alone.

| Page | Initial JS, KiB gzip | Shared with all five | Packages in initial JS |
| --- | ---: | ---: | --- |
| TaxiVis | 477.1 | 65% | Core, DB, map, plot, UI |
| Urbane | 494.9 | 63% | All six individual packages |
| Urban Pulse | 470.5 | 66% | Core, DB, map, plot, UI |
| Urban Chronicles | 342.2 | 91% | Core, map, plot, UI |
| Shadows | 505.5 | 62% | All six individual packages |

Two independent Vite transforms changed only import timing in memory. The script checks the resulting package membership. These are differences between whole page builds, including any chunk redistribution.

| Experiment | Current → variant, gzip bytes | Decision |
| --- | ---: | --- |
| Make the Chronicles DB import static | 350,375 → 493,240 | Keep the current lazy path. It avoids 139.5 KiB at overview startup. Details may incur the cost later. |
| Defer the Shadows reference's `ComputeGpgpu` import until called | 517,599 → 506,932 | A 10.4 KiB reduction, about 2.1%. Prioritize measuring the live depth workload over optimizing this import. |

The builds exclude data, workers, WebAssembly, CSS, tiles and dynamic chunks from these JS sums. The experiment measures bundle sizes only. A 34 MiB uncompressed DuckDB EH binary alone can outweigh the JS differences for DB-dependent workflows. No equivalent non-Autark implementations were timed. A defensible productivity or speedup claim needs matched tasks, data, hardware and correctness checks.

### What moved into the toolkit

History gives stronger evidence of reuse than counts alone. [Core selections](https://github.com/urban-toolkit/autark/commit/229557a0) and [selection SQL](https://github.com/urban-toolkit/autark/commit/46d9ec11) existed before the [TaxiVis integration](https://github.com/urban-toolkit/autark/commit/8581f07b), which also changed map events, selection and tiles. The [Urban Pulse migration](https://github.com/urban-toolkit/autark/commit/9b6f089b) introduced UI and plot brush phases together. [Shadow Profiler integration](https://github.com/urban-toolkit/autark/commit/44bb6086) coincided with camera events and plot brush restoration. The [linked interaction changes](https://github.com/urban-toolkit/autark/commit/6185e5dc) preceded [Urban Chronicles](https://github.com/urban-toolkit/autark/commit/2a8321ff). These commits mix capabilities and migrations. Comparing their line counts as labor savings would confound both.

## Application studies

### TaxiVis

[Visual Exploration of Big Spatio-Temporal Urban Data](https://www2.cs.arizona.edu/~nivanferreira/pdfs/taxivis.pdf) uses visual query composition and a specialized k-d tree index over hundreds of millions of trips. This adaptation of [TaxiVis in Autark](https://github.com/ctsilva/taxivis-autark/tree/a5c6cf9c355dc1d61097e2401e6fe106317ee08a) preserves the question and changes the execution strategy. The [bundled sample](../../usecases/public/data/taxivis/trips-2013-01-1pct.meta.json) contains 144,897 trips, with a scale factor of 100 for estimates. Larger [optional datasets](../../usecases/src/taxivis/README.md) stay outside the default artifact. An estimated count and an observed sample count answer different questions.

**Trace a directed trip query.** [Native drawing](../../usecases/src/taxivis/analysis.ts) sends an arrow to the [query editor](../../usecases/src/taxivis/selection.ts). A core [NamedSelection](../../autk-core/src/selection.ts) stores the places and flow, including its undo history. The [table layout](../../usecases/src/taxivis/sql.ts) maps endpoints to coordinates and neighborhood codes. DB [selectionSql](../../autk-db/src/selection-sql.ts) resolves direction and membership. The [engine](../../usecases/src/taxivis/engine.ts) materializes trip IDs per polygon and endpoint, then reuses them across map and plot queries. [UI state](../../usecases/src/taxivis/main.ts) supports two analyses over the same dataset and optional camera synchronization.

**What remains local.** The hourly series keeps temporal context, the histogram omits its own brush, the scatter omits its own brush, and focused results combine both. A brush filters the table even when only a small sample is drawn. [Registered histogram and line plots](../../usecases/src/taxivis/autkplot.ts) preserve overlapping query shares, gaps and time shading. [Small multiples](../../usecases/src/taxivis/multiples.ts) use canvas. The SQL density grid bins endpoints directly. Replacing it with Pulse's smoothed neighborhood counts would change the measure.

**Best experiment.** Use the reproducible sampling pattern in Chronicles for dot and scatter previews. Keep the full predicate for counts and exports. Compare two fresh sessions with the same link. Today `USING SAMPLE` can produce different marks. Also track region table count while repeatedly editing a polygon. The pair caches cap entries at 64 each, while the region promise map has no comparable eviction policy.

### Urbane

[Urbane](https://static1.squarespace.com/static/568ee2b4cbced6419694f1fc/t/56aa6e94d8af1084311eef30/1454010013383/IEEE%2BVIS_urbane.pdf) combines site exploration with quantitative assessment of urban proposals. This app exercises the widest set of live Autark capabilities.

**Trace a proposal.** [DB preparation](../../usecases/src/urbane/src/db.ts) combines an administrative Manhattan PBF, neighborhoods and seven point datasets. [Road segmentation](../../usecases/src/urbane/src/data.ts) targets 125 ground meters in UTM. [ComputeRender](../../usecases/src/urbane/src/compute-sky.ts) samples sky at road midpoints and `ComputeGpgpu` runs the [weighted score](../../usecases/src/urbane/src/shaders/score.wgsl). A [table and parallel coordinates](../../usecases/src/urbane/src/plot.ts) exchange feature positions with the map. The [application](../../usecases/src/urbane/src/app.ts) preserves building IDs for comparison. The [massing editor](../../usecases/src/shared/building-massing.ts) builds the replacement.

**Two different metrics need two validation plans.**

- [View impact](../../usecases/src/urbane/src/compute-impact.ts) samples 8 heights × 36 azimuths at the target, with a 45° field and 96-pixel tiles. For each surrounding object it averages the fraction of views with any hit. The [count shader](../../autk-compute/src/shaders/render-count.wgsl) stores a binary flag for each object and tile. A sliver and a large facade can produce identical scores. The paper counts pixels. A coverage option would close one gap, while camera placement, occlusion and normalization would still need validation.
- [Sky impact](../../usecases/src/urbane/src/compute-sky.ts) compares road samples within 300 ground meters with the original full-scene baseline. One upward 64-pixel tile per sample measures the sky in a cone. Its interpretation differs from hemispherical exposure and from minutes of direct sunlight. Deltas are percentage points. A change must exceed one point in absolute value to be labeled a gain or loss.

**Best experiment.** Add an opt-in object pixel fraction alongside `sampleRatio`. Test two walls with the same hit count and different projected areas. Meanwhile expose missingness in the score. [Built-in values](../../usecases/src/urbane/src/compute-score.ts) default to zero before inversion, allowing a missing inverted value to contribute one. Imported missing values contribute zero. Show per-indicator contributions, effective total weight and normalization scope before comparing scores across levels.

### Urban Pulse

[Urban Pulse](https://fmiranda.me/publications/urban-pulse/tvcg-2017-urbanpulse.pdf) finds prominent locations through topology and compares their beats across temporal resolutions. The [shipped provenance](../../usecases/public/data/urban-pulse/provenance.json) records 496,675 NYC and 406,802 San Francisco events, with 95 recomputed pulses in each city. Both use UTC. Noon in the two series therefore aligns absolute clock time, with different local activity contexts.

**Trace two independent questions.** A [map region](../../usecases/src/urban-pulse/map.ts) selects reference pulses through core containment. An overview brush narrows candidates. [Similarity](../../usecases/src/urban-pulse/similarity.ts) compares normalized function, local-maximum and significant-maximum sequences over common complete resolutions and assigns candidates to their nearest eligible reference. [Registered similarity](../../usecases/src/urban-pulse/similarity-plot.ts) and [beat](../../usecases/src/urban-pulse/beat-plot.ts) views present the matches. Clicking a time bin separately drives [DB heatmap generation](../../usecases/src/urban-pulse/heatmap.ts) and `updateRaster` for both cities, with a common scale. That action does not recompute pulses.

**What remains local.** The [Python/TTK pipeline](../../usecases/scripts/urban_pulse_python/README.md) computes the scalar fields, topology, simplification, groups, beats and ranks before deployment. Browser density uses a 128 × 128 grid, 650 m neighborhood and smoothing. The [app](../../usecases/src/urban-pulse/app.ts) distinguishes no brush from an active brush with zero matches. [IndexLookup](../../usecases/src/urban-pulse/selection.ts) converts local positions to city-qualified IDs. A shared DB serializes workspace changes, while one pending bin per view replaces older pending work. UI `Latest` alone cannot guarantee this execution order.

**Best experiment.** Compare a UTC view with a second, consistently regenerated local-clock dataset. Include the time basis in the view, cache key and link. Recompute the offline pulses as well as the heatmaps. Changing just the visible labels would misalign the marks and density. Evaluate coalescing with rapid bin changes and delayed queries before considering GPU distance search over only 190 pulses.

### Urban Chronicles

[A Visual Analytics System for Profiling Urban Land Use Evolution](https://arxiv.org/pdf/2112.06122) uses a hierarchical in-memory structure for changing land units. The adaptation moves preparation into [Python](../../usecases/scripts/urban_chronicles/prepare.py) and distributes summaries, compressed geometry and partitioned Parquet. The [dataset documentation](../../usecases/src/urban-chronicles/README.md) reports 12,860,816 annual observations, 887,468 geometry versions and 195 areas across 2011–2025. The overview reads only a small portion of this packaged history.

**Trace a parcel.** The overview uses a [manifest and boundaries](../../usecases/src/urban-chronicles/data.ts). The [map](../../usecases/src/urban-chronicles/map.ts) and [matrix](../../usecases/src/urban-chronicles/matrix-plot.ts) share [color scales](../../usecases/src/urban-chronicles/color.ts) and year selection. Opening a block or filtering starts the DB on demand. Histogram and scatter [brushes](../../usecases/src/urban-chronicles/lot-filter-plots.ts) become [validated Boolean SQL](../../usecases/src/urban-chronicles/lot-filter-model.ts). The scatter uses up to 4,000 rows ordered by BBL hash. Filtering evaluates all eligible lots and keeps the original aggregate for retained locations. “Contains a qualifying lot” and “sum over qualifying lots” must remain distinct options.

**What remains local.** A custom matrix transform sorts, pages and retains source indices. The existing [heatmatrix](../../autk-plot/src/plots/heatmatrix.ts) already handles ordinary two-dimensional bins. The app adds year navigation, row actions and observed versus missing records. A [timeline](../../usecases/src/urban-chronicles/lineage-timeline.ts) and [footprint plot](../../usecases/src/urban-chronicles/parcel-history-plot.ts) display inferred lineage. SQL links consecutive observations in the same block when they reuse geometry or intersect by at least 25% of the smaller area. The links suggest spatial continuity. They cannot establish a legal split or merge, recover cross-block links or date lots before 2011.

**Best experiment.** Add an explicit “matching lots only” aggregate beside the existing location filter. Verify both modes against a block containing one matching and one excluded lot. Expose parent and child overlap fractions with the inference rule. Keep policy and lineage colors local while extracting paged cell navigation and stable IDs.

### Shadows

[Shadow Accrual Maps](https://fmiranda.me/publications/shadow-accrual-maps/tvcg-2018-shadowaccrualmaps.pdf) develops forward and inverse accrual and reuses sun directions over time. The demo implements related questions through several distinct code paths.

| Path | Implementation and consequence |
| --- | --- |
| Live city, impact and monthly | [Scene preparation](../../usecases/src/shadows/engine/scene.ts) uses core reprojection and the building triangulator. [Area analysis](../../usecases/src/shadows/engine/area.ts) and the [direction graph](../../usecases/src/shadows/engine/direction-graph.ts) evaluate clustered directions with a [custom WebGPU depth pass](../../usecases/src/shadows/engine/depth.ts). [Maps](../../usecases/src/shadows/map.ts) update ground rasters and per-building themes. [Monthly bars](../../usecases/src/shadows/charts.ts) present area and signed score. |
| Live contributors | [CPU attribution](../../usecases/src/shadows/engine/attribution.ts) samples the region. Overlapping credit can sum beyond shaded area. Nearest-caster credit partitions it. |
| Validation | [Instant ray tracing](../../usecases/src/shadows/engine/instant.ts) uses `ComputeGpgpu`. It is imported through [preview](../../usecases/src/shadows/engine/preview.ts) and [accrual](../../usecases/src/shadows/engine/accrual.ts). Both branches of live area computation choose depth, including an explicit trace override on the unclustered branch. |
| Experimental | [Forward](../../usecases/src/shadows/engine/forward.ts) and [inverse](../../usecases/src/shadows/engine/inverse.ts) implementations have GPU checks. Neither drives the Manhattan UI. |

**Interpretation.** The [entrypoint](../../usecases/src/shadows/main.ts) calls [initial restoration](../../usecases/src/shadows/ui.ts) and runs shadows on load, despite the [README](../../usecases/src/shadows/README.md) describing manual startup. The default uses a 512 × 512 ground grid, a 4096² depth texture, a 1 m bias and 15-minute steps. Building values aggregate area-weighted triangle samples. [Estimated heights](../../usecases/src/shadows/engine/heights.ts), incomplete occluders, clustering and grid resolution all affect the result. Gross reports mean minutes per day. Continuous reports the longest unbroken run on a single day.

**Best experiment.** The depth routine requests and destroys a GPU device and builds pipelines per evaluated daylight direction with geometry. Prototype a reusable session using [compute's existing internal device manager](../../autk-compute/src/device-manager.ts). Keep device ownership explicit, reuse pipelines and buffers where possible, and invalidate scene-specific data on edits. Measure time and peak memory for identical samples. Compare ground and surface classifications separately before enabling a different accrual algorithm.

## Integration priorities

### Two working experiments across the five apps

**1. Carry the same selection from TaxiVis to Urban Pulse.** The [selection experiment](../../usecases/scripts/study-shared-selection.mjs) creates one core `NamedSelection` for a WGS84 rectangle spanning longitude −74.00 to −73.97 and latitude 40.75 to 40.77. It first selects January 2013 in New York wall time, using a half-open interval. For Flickr that means 05:00 UTC on January 1 through, but excluding, 05:00 UTC on February 1. It maps each schema to the same DB selection API and compares every returned source row ID with core `pointInRing`.

| Input | Columns | Rows in the window | Inside the rectangle | Row ID differences |
| --- | --- | ---: | ---: | ---: |
| TaxiVis sample pickups | `px, py` | 144,897 | 35,681 | 0 |
| Urban Pulse NYC raw events | `longitude, latitude` | 6,444 | 1,779 | 0 |

This validates reuse of the spatial predicate on two schemas for one region. It does not establish correlation between mobility and photography. One input is sampled trips, the other is recorded events with repeated coordinates. A useful first feature would open the same place and period in two views and compare hourly shares, each normalized by its own total with counts shown. Use raw events for this question. The packaged pulse ranks summarize a different, multi-year population.

**2. Take a parcel from Chronicles into Urbane and Shadows.** The [geometry experiment](../../usecases/scripts/study-parcel-scenario.mjs) reads the first MN17 parcel shard. Of 732 geometry versions, 330 are single-ring polygons with five coordinates including closure. For each, it creates a hypothetical 10 m site in map coordinates, then builds a 12 m base and 18 m upper block at 75% width and depth. It independently calls Urbane's replacement path and Shadows' addition path, which projects the WGS84 footprint itself.

All **330** pairs agreed on geometry, part heights and source ID. The Shadows scene builder produced **10,784 triangles** across those individual scenes, with zero skipped buildings. Both apps delegate to the same massing helper. The result demonstrates adapter consistency. Independent geometric accuracy remains untested. The experiment uses isolated hypothetical sites and excludes complex polygons, holes, missing heights, surrounding occlusion and actual OSM building correspondence.

A useful first feature would let a planner open one **hypothetical design** from Chronicles in both apps. Store the parcel version, year, geometry, CRS, block dimensions and an explicit scenario ID. Keep any real OSM IDs separate. Ask for a site match or show overlap candidates before removing existing buildings. Display changes in road sky, view coverage and shadow minutes separately. Parcel area, building footprint and permissible development envelope are different quantities.

### Recommended order

Priority reflects observed failures, the number of workflows that benefit, and confidence in the underlying behavior. Effort is relative. Small changes use existing APIs, medium changes span package boundaries, and large changes involve new GPU or spatial methods. These proposals are outside the measured baseline.

| Order | Change and owner | Evidence and scope | Acceptance test | Effort |
| --- | --- | --- | --- | --- |
| 1 | Uniform DuckDB asset location in `usecases`, startup errors in DB | Three preview failures. Two apps already specify the correct directory. | Open all five pages at root and a nested base. Reach both Pulse densities, both Manhattan results and a parcel detail. Remove the worker in a fixture and require a visible retryable error. | Small for asset paths, medium for failure handling |
| 2 | Repair the Urbane GPU fixture and refresh the smoke checklist | The checked-in highlight test fails before its assertions. The Shadows startup description is stale. | Run all seven GPU modules unmodified and check the actual initial shadow pass in preview. | Small |
| 3 | Camera codec in UI with a map adapter | All five use [the same helper](../../usecases/src/shared/camera-param.ts). Core already models camera state. | Round-trip perspective, orthographic and legacy six- and nine-number links. Interrupt motion manually. Restore two linked views without event loops. | Small |
| 4 | Shareable region and time window in core, DB and UI | The two-schema experiment works. TaxiVis and Chronicles both filter full data through sampled plots. | Preserve endpoint role, time zone, inclusive and exclusive bounds, empty brush semantics and SQL row membership after reload. Reject a flow when a destination app only accepts points. | Medium |
| 5 | Portable building scenario in shared code, then core and UI | The geometry experiment works for simple sites. [One file](../../usecases/src/shared/building-massing.ts) currently mixes geometry and DOM. | Round-trip edits through both apps. Add holes, disconnected sites, estimates and ID conflicts. Keep baselines immutable. Reject an ambiguous real building replacement. | Medium |
| 6 | Object pixel coverage in compute | Urbane's current binary visibility misses changes in projected area. | Keep existing `sampleRatio`. Specify the pixel denominator, test partial occlusion, empty sky, multiple heights and a known-size wall. Report memory use across object counts. | Medium |
| 7 | Stable view identities and brush replay in core, plot and UI | Pulse translates city IDs, Chronicles handles lot-year keys and TaxiVis coordinates samples. [linked](../../autk-ui/src/selection.ts) expects aligned identities. | Reorder, filter and page the data. Hover and selection must still address the right record. Restore a brush with no sampled hits and preserve its original numeric predicate. | Medium |
| 8 | Coalesced queries and bounded caches in UI and DB | Pulse serializes DB work, TaxiVis caches regions, Chronicles cancels stale display work. | Submit A, B and C while A runs. Execute A and C, display only C. Test workspace isolation, rejection, eviction during use and teardown. | Medium |
| 9 | Reusable depth computation in compute | Shadows owns device acquisition, projection, buffers and readback. Forward and inverse paths have narrower validation. | Compare current and reused-device runs on the same Manhattan inputs. Report setup, upload, dispatch, readback, cache bytes and disagreement by receiver class. Test cancellation and device loss. | Large |

**Existing features to try first.** Keep current map drawing tools for flows, regions and construction. Use UI `linked` only where identities already match or an adapter is in place. Try [plot contract checks](../../autk-plot/src/index.ts) on the seven custom views. Provide a public axis-activation event if the [Urbane plot](../../usecases/src/urbane/src/plot.ts) still needs to inspect D3's private `__data__` and CSS selectors after that review. Expose viewport padding for [Chronicles framing](../../usecases/src/urban-chronicles/map.ts) only after testing the current fit APIs with open drawers. Keep domain-specific metrics, chronology inference and scoring policy out of general UI controls.

**Research gate.** Before claiming a better scientific implementation, compare alternatives at equal inputs. For TaxiVis measure exact membership and refresh latency across the three dataset sizes. For Pulse compare precomputed ranks and bin counts against the same source, time basis and topology settings. For Chronicles compare direct partition sums and a curated split/merge sample. For Urbane render analytic scenes with known projected coverage. For Shadows separate ground, roof and facade errors against ray references at multiple sun angles. Record software versions, hardware, input hashes, cold and warm starts, p50 and p95 interaction latency, peak memory and failed runs. The measurements below establish an initial functional baseline.

## Verification

### Production startup in Chrome

A local Vite production build succeeded. Headless Chrome opened the built pages in disposable profiles using the repository's preview configuration. The preview server can prefer locally prepared Chronicles files when present. Readiness was checked through loading state, visible content and console errors. The intervention changed only the local server path for DuckDB resources.

| Page | Unmodified preview | Temporary route for the default DB asset path |
| --- | --- | --- |
| TaxiVis | Opened the sample, map and plots. | Unneeded |
| Urban Chronicles | Opened overview and `#area=BK09&block=199`. The latter requested the worker and WASM and showed the tax lot matrix for Brooklyn block 199. | Unneeded |
| Urban Pulse | The worker failed while loading events. Both maps existed without their density results. | Both maps reported 11:00 counts of 27,871 and 23,900 events. |
| Urbane | The worker failed at database initialization. | Finished road sky exposure and displayed the exploration workspace. |
| Shadows | The worker failed at database initialization. | Completed the initial four-hour query with 16 GPU directions, zero cache hits and 240 daylight minutes. |

**Demo deployment issue.** The build and loader configuration disagree. The existing `assetBaseUrl` option supports this layout. [Ownership and evidence](01-PACKAGE-FOUNDATION.md#finding-ownership)

**Cause and fix to test.** [Vite](../../usecases/vite.config.ts) emits both worker/WASM variants only in `assets/taxivis-db/`. [TaxiVis](../../usecases/src/taxivis/main.ts) and [Chronicles](../../usecases/src/urban-chronicles/data.ts) pass this production `assetBaseUrl`. [Urbane](../../usecases/src/urbane/src/db.ts), [Shadows](../../usecases/src/shadows/data.ts) and [Pulse](../../usecases/src/urban-pulse/heatmap.ts) use the [DB default](../../autk-db/src/duckdb-browser.ts), which resolves files beside the JS chunk. Chrome reported an `importScripts` failure for `/assets/duckdb-browser-eh.worker.js` in all three. Rewriting local requests from `/assets/duckdb-*` to `/assets/taxivis-db/duckdb-*` restored startup. A durable fix can emit sibling assets for all consumers and update both explicit callers, or use one base-aware initialization helper everywhere. Avoid shipping duplicate WASM binaries. No production code, deployment settings or checked-in fixtures were changed for this study.

### Automated evidence

- **232/232** Vitest tests passed across 49 use-case files. **267/267** browser checks passed across the wider use-case workspace. Both include work beyond these five apps. The browser harness exercises components and interactions separately from the production preview.
- **6/7** targeted WebGPU modules completed as checked in. [Sky impact](../../usecases/test/urbane/urbane-sky-impact.webgpu.ts) passed, as did Shadows area, depth, instant, forward and inverse checks. The [road-highlight fixture](../../usecases/test/urbane/urbane-road-highlight.webgpu.ts) called `beginImpact` without loading `active_buildings`. The [map wrapper](../../usecases/src/urbane/src/map.ts) also expects `table_osm_roads` for sky mode. A temporary copy that loaded both baseline layers passed the original assertions with 188 road and 576 site highlight pixels. This isolates a fixture setup issue. It leaves the checked-in failure reproducible.
- The [Chicago area diagnostic](../../usecases/test/shadows/shadow-profiler-area.webgpu.ts) compared depth maps to offset GPU rays at one sun angle. Ground disagreements were 0/128. Building surfaces differed at 9/128 before orientation handling and 7/128 after. Its completion criterion is coverage of the workload. These deterministic observations provide no Manhattan-wide accuracy guarantee.
- The original offline pipelines, larger optional taxi datasets, every browser gesture, remote hosting and paper-scale performance were outside this run.

### Reproduce the study

Run from the repository root with installed dependencies. The recorded environment used Node 26.13.0 and Chrome 159.0.8154.59. The first command builds the workspace libraries through the root pretest hook. The scripts print the inventory, byte counts and integration checks without editing application sources.

```sh
npm test -- usecases/test
npm run build -w usecases
node usecases/scripts/study-paper-apps.mjs
node usecases/scripts/study-shared-selection.mjs
node usecases/scripts/study-parcel-scenario.mjs
npm run test:browser -w usecases
for suite in usecases/test/urbane/*.webgpu.ts usecases/test/shadows/shadow-profiler-{area,depth,instant,forward,inverse}.webgpu.ts
do
  node autk-compute/test/run-webgpu.mjs "/$suite"
done
npm run preview -w usecases
```

For the startup comparison, open each catalog entry and inspect the requested worker URL. Repeat the three failing pages with a temporary preview server rewrite as described above. The measurements concern this checkout. A host with its own asset routing can give different results.
