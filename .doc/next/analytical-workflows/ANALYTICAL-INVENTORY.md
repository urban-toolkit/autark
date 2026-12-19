# Analytical operations across Autark

[Workflow roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Library guide](LIBRARY-INVENTORY.md) · [Implementation proposal](PRIORITIES-AND-OWNERSHIP.md) · [Unified filter contract](PREDICATE-CONTRACT.md)

**Scope.** The initial review covers the five applications below and the public capabilities of Core, DB, Compute, Map and Plot at `c9663de3`. The inventory follows operations that change membership, measures, grouping or the visible population. SQL means a statement written by the application. DB means an operation requested through an Autark DB method, which may generate SQL internally. JS includes application code and library calls running in memory.

## Where each question runs

| Application | Application SQL | DB operations | In memory or on the GPU | Unit of analysis |
| --- | --- | --- | --- | --- |
| TaxiVis | Trip filters, region membership, sampling, counts, means and density grids | CSV and GeoJSON loading, spatial predicate generation, cached tables | Selection and brush coordination, map and chart presentation | Trip, endpoint, hour, neighborhood or grid cell |
| Urban Chronicles | Parquet scans, lot predicates, grouped frequencies, window statistics, spatial intersections | DuckDB execution through `rawQuery` | Matching location IDs, historical measures, parcel lineage and plots | Lot observation, geometry version, block or neighborhood |
| Urbane | Nested neighborhood membership and temporary copies | OSM, GeoJSON and CSV loading, intersection and proximity joins, grouped measures | Feature selection, weighted scores, sky exposure and visibility comparisons | Neighborhood, building, road or viewpoint |
| Urban Pulse | Equality on a temporal bin | Per-city workspace, CSV and GeoJSON loading, filtered table, heatmap and raster readback | Region containment, beat filters, rank, similarity and linked brushes | Event, raster cell or pulse |
| Shadows | No application-written SQL found | OSM extraction and layer retrieval | GPU simulation, region masks, scenario differences, metrics and attribution | Building part, receiver, cell, source or time sample |

Four apps issue SQL. Only TaxiVis and Chronicles build substantial Boolean filters from interactive plot conditions. Urbane tests membership inside a collection. Pulse filters events and pulses at different stages. Shadows is a useful test of where a row predicate stops being the right abstraction.

## Application evidence

### TaxiVis

- [Loading](../../../usecases/src/taxivis/main.ts) and [query execution](../../../usecases/src/taxivis/engine.ts) separate source data, cached region tables, query snapshots and result draws. A stale request must not replace a later result.
- [Spatial and attribute SQL](../../../usecases/src/taxivis/sql.ts) combines pickup, dropoff, either endpoint and directed flows with inclusive attribute ranges. It uses linked neighborhood IDs or cached point-in-region matches. The matched endpoint and the endpoint drawn on the map can differ.
- Pickup time uses an inclusive start and exclusive end. Weekday and hour sets further constrain the window. All days selected removes that restriction. Selecting no days matches no rows. A fractional hour and fare per mile are derived values. Trips below 0.1 distance have no fare-per-mile value.
- The [four view scopes](../03-ANALYTICAL-WORKFLOWS.md#keep-view-scope-separate-from-predicate-semantics) omit different filters. Histograms clamp underflow and overflow into the outer bins. Scatter and endpoint samples are drawn after filtering. Hourly averages skip missing measures. A trip can contribute two endpoints to a neighborhood or heat grid. The grid groups projected coordinates by cell, optionally by day.
- [Plot brushes](../../../usecases/src/taxivis/autkplot.ts) supply bin keys or data extents. [Exports and map queries](../../../usecases/src/taxivis/engine.ts) use the focused filter. A random dot sample cannot establish trip membership.

### Urban Chronicles

- [Lot queries](../../../usecases/src/urban-chronicles/data.ts) read selected Parquet partitions by year and optional block. Frequency queries count non-null values. Scatter extents and positive-value quantiles use window functions before a deterministic sample ordered by the hash of the lot ID and then the ID, limited to 4,000 rows.
- [The editor](../../../usecases/src/urban-chronicles/lot-filter-model.ts) validates condition references, integer histogram bounds, finite scatter bounds and categorical lists. It handles parentheses and NOT, AND, OR precedence. Missing values become false at each condition. A rectangular brush combines two inclusive ranges.
- [Location selection](../../../usecases/src/urban-chronicles/main.ts) resolves distinct matching neighborhood, block or lot IDs from the eligible population. A matching child can retain its parent's history. Keep the displayed parent measure separate from the sum over matched children. Geometry lookup also excludes missing geometry IDs.
- [Parcel links](../../../usecases/src/urban-chronicles/data.ts) compare consecutive observations, reuse equal geometry IDs and test changed shapes for positive overlap of at least 25% of the smaller area. [Parcel history](../../../usecases/src/urban-chronicles/parcel-history.ts) derives parent relationships, connected lineages and age in JS. The overlap rule is specific to this analysis.

### Urbane

- [Data preparation](../../../usecases/src/urbane/src/db.ts) associates buildings with neighborhoods, counts dataset points by neighborhood and averages road sky view. Active buildings pass an SQL `EXISTS` over `json_each` of spatial matches with a neighborhood name in the requested list. A building matching two requested neighborhoods still contributes one building row.
- Centroid proximity joins count nearby points at a configured distance and average road sky view within 300 meters. Uploaded CSV indicators use temporary relations, counts, optional value aggregation and coverage checks. Keep missing coverage distinct from a measured zero.
- [Scoring](../../../usecases/src/urbane/src/compute-score.ts) combines active indicators, weights and direction choices in ComputeGpgpu. [ComputeRender](../../../usecases/src/urbane/src/compute-sky.ts) measures sky visibility by class. [Visibility impact](../../../usecases/src/urbane/src/compute-impact.ts) and [road impacts](../../../usecases/src/urbane/src/compute-sky.ts) select local geometry and compare baseline and proposal. [Table and parallel-coordinate selection](../../../usecases/src/urbane/src/plot.ts) links features by identity.
- Scalar membership could eventually handle the inner name test. Replacing the outer existential test with a join can duplicate buildings and distort downstream aggregates.

### Urban Pulse

- [Heatmap generation](../../../usecases/src/urban-pulse/heatmap.ts) validates a resolution-specific integer bin, switches city workspace and materializes matching events. DB counts events near each fixed grid cell and applies configured smoothing. This differs from TaxiVis assigning an endpoint to one grid cell.
- [Pulse selection](../../../usecases/src/urban-pulse/app.ts) tests pulse coordinates against drawn regions to choose references. The overview brush restricts similarity candidates. The similarity brush further narrows that set. An active brush containing no IDs is meaningful. Clearing it restores upstream context.
- [Rank](../../../usecases/src/urban-pulse/selection.ts) uses precomputed or derived resolution components. [Similarity](../../../usecases/src/urban-pulse/similarity.ts) excludes references, applies same-city or other-city restrictions when requested, finds the closest comparable reference and orders results. [Beat filters](../../../usecases/src/urban-pulse/beat-plot.ts) require every selected bin state to match. Missing beat data fails an active condition.
- The SQL filter selects events. The linked views select pulse records. Sharing an operator does not imply a shared row set.

### Shadows

- [Loading](../../../usecases/src/shadows/data.ts) extracts OSM layers. [The app](../../../usecases/src/shadows/app.ts) prepares geometry and coordinates the simulation. [Instant shadows](../../../usecases/src/shadows/engine/instant.ts) use ComputeGpgpu for a small-scene reference. The app also implements [depth](../../../usecases/src/shadows/engine/depth.ts), [forward](../../../usecases/src/shadows/engine/forward.ts) and [inverse](../../../usecases/src/shadows/engine/inverse.ts) WebGPU paths.
- [ROI metrics](../../../usecases/src/shadows/engine/metrics.ts) use a point-in-ring mask, exclude nonfinite cells from valid area and count missing cells separately. Instant and accumulated exposure use different weighting. Display thresholds operate on a separate band.
- [Scenario analysis](../../../usecases/src/shadows/engine/scenarios.ts) edits features by source ID and computes signed deltas, including areas above strict 30- and 60-minute thresholds. [Attribution](../../../usecases/src/shadows/engine/attribution.ts) ranks sources by weighted area. Changing a display threshold must preserve the underlying statistics.

## Library inventory

[Read the library guide](LIBRARY-INVENTORY.md) for a six-lot query, its SQL and Plot results, and code examples for Core, DB, Plot, Map and Compute. The guide traces a selection from domain keys to highlighted features and explains why filtering a scene can change a measurement.

## Priorities and ownership

[Read the implementation proposal](PRIORITIES-AND-OWNERSHIP.md) for the Core and DB responsibilities, a five-trip TaxiVis fixture, proposed files, compiler examples and migration criteria for each application.

## Existing evidence and remaining checks

The focused review ran 224 tests across 22 Vitest files and 39 Plot browser tests. These are existing regression checks. They do not establish equivalence with a future compiler.

| Area | Existing examples | Next evidence needed |
| --- | --- | --- |
| TaxiVis | [Selection and SQL](../../../usecases/test/taxivis-selection.test.ts) | Execute all four scopes on fixed trips. Compare exact IDs, time boundaries, overflow counts and sampled versus eligible rows. |
| Chronicles | [Conditions](../../../usecases/test/urban-chronicles-lot-filters.test.ts), [lineage](../../../usecases/test/urban-chronicles-parcel-history.test.ts) | Execute nested negation on null and quoted categories. Include an unsampled match and assert the parent total. |
| Urbane | [CSV scoring](../../../usecases/test/urbane/urbane-csv-score.test.ts), [impact](../../../usecases/test/urbane/urbane-impact.test.ts) | [Drill-down tests](../../../usecases/test/urbane/urbane-drilldown.test.ts) cover empty, single and multiple neighborhood matches, quoted names and explicit score saves. |
| Pulse | [Heatmap](../../../usecases/test/urban-pulse/urban-pulse-heatmap.test.ts), [similarity](../../../usecases/test/urban-pulse/urban-pulse-similarity.test.ts) | Check event IDs at first, last and empty bins independently of active and cleared pulse brushes. |
| Shadows | [Metrics](../../../usecases/test/shadows/shadow-profiler-metrics.test.ts), [scenarios](../../../usecases/test/shadows/shadow-profiler-scenarios.test.ts) | Keep existing domain tests. If threshold logic changes, check exact boundary values, missing cells and display independence. |
| Libraries | [Plot filtering](../../../autk-plot/test/filter-topk.browser.ts), [DB selections](../../../autk-db/test/selection-sql.test.ts), [Map picks](../../../autk-map/test/picking-skipped.test.ts), [Compute ownership](../../../autk-compute/test/render-mesh.test.ts), [Core selection](../../../autk-core/test/selection.test.ts) | Compare only equivalent typed inputs across executors and record intentional legacy differences. |
