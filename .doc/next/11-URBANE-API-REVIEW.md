# Urbane and the Autark public API

**Scope** · Urbane at [cc8304f7](https://github.com/urban-toolkit/autark/commit/cc8304f7) · [Public API inventory](10-PUBLIC-API.md) · [Previous integration results](../archive/analytical-workflows/GROUP-G-INTEGRATION.md#urbane-results)

## Implementation follow-up

The sections below record the original review. The [Urbane guide](../../usecases/src/urbane/README.md) describes the revised application.

| Group | Implemented behavior |
| --- | --- |
| A | Core resolves walls. A negative `min_level` on a 34 m target now puts the first camera at 3.4 m. [Configuration](../../usecases/src/urbane/src/config.ts) distinguishes score and visibility distances in map units from sky analysis in UTM meters. Building scores retain the historical radius. |
| B | [RoadSearch](../../usecases/src/urbane/src/db.ts) caches numeric UTM samples on demand and uses `ST_DWithin`. [UrbaneData](../../usecases/src/urbane/src/db.ts) queries the visibility context by envelope and passes validated matrices to `loadCsv`. Both use the existing workspace. |
| C | Exploration uses session IDs. [UrbanePlots](../../usecases/src/urbane/src/plot.ts) reuses both plots for score changes and applies `StyleChange` updates in place. [The WebGPU regression](../../usecases/test/urbane/urbane-colors.webgpu.ts) covers Map and Plot in both directions. [The browser regression](../../usecases/test/browser/urbane-axis.browser.ts) covers resizing, focus, keyboard activation, selection and sorting. |
| D | The app uses `tabs`, `kpiGrid` and independent `Latest` guards. [Indicator metadata](../../usecases/src/urbane/src/config.ts) and [impact classification](../../usecases/src/urbane/src/compute-impact.ts) are shared by the relevant views. |

A local DuckDB-Wasm comparison with the same Manhattan PBF and the three sites below matched every original segment ID in baseline order. The first DB search, including sample preparation, took about 100 ms. Subsequent searches took about 5 ms each. The original uncached loop took 62, 60 and 53 ms. A version caching points in JavaScript took 64, 8 and 2 ms. These single-run timings exclude PBF loading and GPU work. The DB path defers its first cost until sky analysis and keeps geometric distance evaluation in the database. No general performance or memory improvement follows from these measurements.

## Original decision summary

Urbane already delegates spatial joins, GPU scoring, visibility rendering, map drawing, picking and chart construction to Autark. The best opportunities are specific. Replace the second building-height parser with Core, remove fragile Plot event wiring, keep feature identities through the interaction path and reuse DB for proximity tests where the populations and coordinates match. None of these requires coupling two Autark packages.

| Priority | Finding | Evidence | Decision |
| --- | --- | --- | --- |
| 1 | Building part elevations differ from Core | Reproduced with a negative `min_level` | Use `resolveBuildingParts` and retain Urbane's target choice. |
| 1 | A width change breaks the chart-to-map color callback | Reproduced in Chrome | Stop binding listeners to generated SVG nodes. |
| 1 | Two meanings of 300 meters | Measured on Manhattan data | Define the intended units for scoring separately from the sky-impact query. |
| 2 | `nearbyRoads` implements a spatial search | Same IDs from `spatialQuery` on three sites with metric samples | Reuse DB after preparing the correct samples. Compare end-to-end cost before switching. |
| 2 | Selection IDs become positions and then IDs again | Traced Map, Plot and app callbacks | Pass `AutkId[]` through the app, resolving positions only for array access. |
| 2 | Both plots are rebuilt for score-only updates | Traced weight updates | Try `updateCollection` when the chart configuration is unchanged. |
| 3 | Manual tabs, stale-result checks and repeated field definitions | Source review | Reuse UI where behavior matches. Centralize app-specific field metadata. |

## 1. Can DB replace nearbyRoads?

**Yes, for the search.** The app still chooses the samples, defines the footprint and relates matches back to full road segments. An ordinary proximity join between the existing buildings and roads tables answers a different question.

[Road segmentation and sampling](../../usecases/src/urbane/src/data.ts) split roads at shared nodes and into balanced segments targeting 125 m, capped at 150 m. The eye is 1.5 m above the on-road midpoint measured along the path. [Sky impact](../../usecases/src/urbane/src/compute-sky.ts) measures horizontal distance from this point to the original site's footprint, including courtyards and separate parts. It keeps the complete segment. The proposal changes the occluders, while the original site determines the comparison population.

[DB's vector join](../../autk-db/src/use-cases/spatial-join/queries.ts) uses `ST_DWithin` in workspace coordinates. With `useCentroid: true`, it takes **both** centroids. With `false`, it compares the two stored geometries. The join [updates the root table](../../autk-db/src/use-cases/spatial-join/use-case.ts) and retains unmatched roots. Use the sites as roots and read their matches. Counting root rows would count sites.

### Manhattan experiment

A temporary Vitest probe loaded the [bundled Manhattan PBF](../../usecases/src/urbane/src/config.ts) through AutkDb with the five Urbane base layers. It produced 8,727 buildings and 19,543 segmented roads. The probe ran the real segmentation, midpoint and `nearbyRoads` functions. Sky scores and a GPU run are unnecessary for this membership test.

Each column identifies a building by `building_id`. Each value counts matching road samples. The comparison used sets of original segment positions, independent of DB result order. All three sites have a single polygon and a valid wall.

| Operation, radius 300 | 264685189 | 278039446 | 271812747 |
| --- | ---: | ---: | ---: |
| Current Urbane, midpoint to footprint in EPSG:32618 | **78** | **142** | **81** |
| DB, centroid to centroid in EPSG:3395 | 45 | 66 | 50 |
| DB, full segment to footprint in EPSG:3395 | 49 | 100 | 61 |
| DB, midpoint to footprint in EPSG:3395 | 46 | 88 | 51 |
| DB, `rawQuery` with `ST_Transform` on both operands and `ST_DWithin` in EPSG:32618 | **78** | **142** | **81** |
| DB, `spatialQuery` with midpoints and footprints in EPSG:32618 | **78** | **142** | **81** |

Both metric DB variants returned **zero missing and zero extra segment IDs** at every tested site. The three workspace-coordinate queries missed matches. This is a membership check on three sites. It establishes neither a speedup nor universal equivalence.

### Reproduce the public API approach

1. Run `segmentRoadNetwork` on `table_osm_roads` and `roadViewpoints` once on that result. Keep the original segment position as a unique property, such as `idx`. Strip the camera height for the 2D query.
2. Use a separate analysis workspace with `{ crs: 'EPSG:32618', precisionGrid: 0.01 }`. Supply `sourceCrs: 'EPSG:3395'` when loading the projected source data. Load all midpoints first so a tiny site's extent does not clip the network. Check the stored sample count. The probe retained all 19,543 points.
3. Load the three site polygons as a temporary root layer with their original source keys. For production, ensure the workspace extent covers whole site footprints too. Keep mutations isolated from Urbane's original spatial joins.

```typescript
await db.spatialQuery({
    tableRootName: 'sites',
    tableJoinName: 'samples',
    near: { distance: 300, useCentroid: false },
});
const sitesWithMatches = await db.getLayer('sites');
```

4. For each site, collect `properties.sjoin.matches[].properties.idx`. Select complete baseline segments in baseline order. Preserve the existing impact IDs or migrate all their consumers together. A repeated OSM way ID cannot identify a segment.
5. Restore the original workspace in `finally` and serialize access if sharing a DB instance. A separate workspace changes the active schema. An alternative is a read-only SQL query with transformed geometry in the original workspace. Neither approach requires a new public method.

**Before changing the app**, retain the [boundary, hole and disconnected-part tests](../../usecases/test/urbane/urbane-sky-impact.test.ts). Add DB parity cases for each, including line-based rings, overlapping building parts, an empty result and precision-grid rounding at exactly 300 m. Urbane compares squared distance with a small tolerance. SQL and the import precision grid can treat nearly coincident boundaries differently. Compare startup, first proposal, repeated proposals, memory and workspace switching with a cached in-memory midpoint alternative.

**Low-risk improvement now.** [`openProposal`](../../usecases/src/urbane/src/app.ts) synchronously computes nearby roads even when the initial analysis is building visibility. It does so after changing the map. Cache the samples at startup or derive them lazily, and defer the search until sky analysis is requested. Keep the same sample coordinates for baseline and proposed runs. A DB migration makes this operation asynchronous, so a late result must be tied to the current site and scenario.

### A second, independent distance issue

[Building scores and uploaded indicators](../../usecases/src/urbane/src/db.ts) use `near: { distance: 300, useCentroid: true }` in the default EPSG:3395 workspace. The [Urbane guide](../../usecases/src/urbane/README.md) describes the radius as 300 m. At longitude −73.985 and latitude 40.748, moving 300 projected units east measured **227.53 m** after transforming both endpoints to EPSG:32618 with Core. Sky impact already uses the metric projection.

Choose explicitly whether the score means 300 ground meters or 300 workspace units. Changing the score radius can change counts, normalization and ranking. Preserve the scoring rule's centroid choice unless the product definition changes. The 1,500-unit visibility context is separately documented as projected units.

## 2. Findings by module

### Core and Compute

**Confirmed duplicate with a numerical consequence.** [`buildingParts`](../../usecases/src/urbane/src/compute-impact.ts) resolves part attributes, chooses height and base tags, converts levels by 3.4 and tests validity. [Core's `resolveBuildingParts`](../../autk-core/src/building-feature.ts) already handles these operations, including inherited attributes. [The shared massing helper](../../usecases/src/shared/building-massing.ts) already calls Core.

For a 34 m target with `min_level: -1` and no other base tag, Core resolves a base of 0 m. Urbane uses −3.4 m. The first camera at 10% of the wall span therefore sits at **0.34 m** in the current app and would sit at **3.40 m** using Core. The PBF inspection found 13 parts carrying negative `min_level` values. This does not establish that every such part becomes a selected target. Use Core's valid wall values and test the changed cases. Retain Urbane's bounding-box ranking and eight camera heights as explicit analytical choices.

| Current work | Existing capability and recommendation |
| --- | --- |
| Road splitting and on-road midpoints | [Compute's default origins](../../autk-compute/src/pipelines/render/viewpoint.ts) use geometry centroids. A bend's centroid can be off the street. Keep the sampling rule. Share cumulative lengths between segment generation and sampling if profiling warrants it. |
| Point containment and edge distance | [Core](../../autk-core/src/selection.ts) exports `pointInGeometry` for polygons, holes and collections. It does not return minimum boundary distance. Core's `buildingPolygons` helper is internal. Avoid depending on its source path. |
| [Sky and visibility](../../usecases/src/urbane/src/compute-sky.ts) | Already uses `ComputeRender.run` with class or object aggregation. Keep viewing directions, common coordinate origin for sky, complete occluders, per-height aggregation and deltas in Urbane. |
| Object identity | [`computeImpact`](../../usecases/src/urbane/src/compute-impact.ts) copies every context feature to add `urbaneId`. Compute accepts `objectIdProperty: 'building_id'`. All 8,727 loaded buildings had this property. Check uniqueness and proposal identity first. When only `feature.id` exists, retain an explicit adapter because [Compute's fallback](../../autk-compute/src/pipelines/render/render.ts) uses session IDs. |
| [Weighted scoring](../../usecases/src/urbane/src/compute-score.ts) | Already uses `ComputeGpgpu.run` and a domain shader. Ordered results follow an optimized property update. Reordered results use `applyCollectionChanges`. Keep the validation and [measured tradeoff](../archive/analytical-workflows/GROUP-G-INTEGRATION.md#score-update-cost). |

### DB

- **Already delegated.** [UrbaneData](../../usecases/src/urbane/src/db.ts) uses DB for OSM, GeoJSON and default CSV ingestion, spatial matching, counts, averages, sums and normalization. Replacing the segmented road table is appropriate because segmentation changes geometry and membership.
- **Keep the drill-down query.** `EXISTS` and `json_each` search a nested array of neighborhood matches. Core's scalar filter has no array-existential operator. The query keeps a shared building once. [Tests](../../usecases/test/urbane/urbane-drilldown.test.ts) cover overlaps and empty selections.
- **Partial overlap on uploads.** [CSV preparation](../../usecases/src/urbane/src/data.ts) builds GeoJSON points before `loadGeojson`. [`loadCsv`](../../autk-db/src/use-cases/load-csv/interfaces.ts) accepts `csvObject` and coordinate columns. Try a validated matrix if it removes allocations. Keep header preview, limits, row-level diagnostics, missing-value policy and indicator direction. Verify counts and null handling before replacing the current path.
- **Normalization has different scope.** Uploaded building values are cached across Manhattan and normalized over the active view. DB's [normalization window](../../autk-db/src/use-cases/spatial-join/queries.ts) uses the entire join root and coalesces missing values to zero. Urbane excludes missing observations from min/max. A direct substitution can change scores.

### Map and Plot

**Confirmed interaction defect.** [Plot's parallel coordinates](../../autk-plot/src/plots/pcoordinates.ts) already toggle the color field on axis clicks. [UrbanePlots](../../usecases/src/urbane/src/plot.ts) separately attaches a listener to `.autkAxisLabels text.axis-label`, reads D3's `__data__` and mirrors the toggle to notify the app. [Plot's width observer](../../autk-plot/src/plot-base-interactive.ts) redraws the chart and [replaces SVG children](../../autk-plot/src/plots/registered.ts). Urbane's own observer only rebuilds on height changes.

A Chrome 159 probe used three neighborhoods and the real `UrbanePlots` class. Clicking the school axis at 600 × 270 px emitted `sjoin.count.school`. After resizing to 430 × 270 px and confirming replacement of the label, clicking the same axis emitted no second callback. The map can lose color synchronization. The current public Plot events expose no axis-color change. An application-level delegated listener on the stable host can survive redraws but still relies on Plot markup. If axis clicks are required, consider a public event only after evaluating that limitation. A controlled external selector is another option if the interaction design changes.

**Other opportunities**

- [Map](../../usecases/src/urbane/src/map.ts) uses the built-in `RegionDrawer`, thematic updates, tiles, camera events and selection API. [The app](../../usecases/src/urbane/src/app.ts) converts selections from `AutkId[]` to positions and the receiving view converts them back. Preserve session IDs for views of the same population. Resolve source keys separately across `active_buildings`, baseline buildings and proposal layers. Test with differently ordered views.
- `updateWeights` calls `reloadPlots`, destroying the table and parallel chart. Try [`updateCollection`](../../autk-plot/src/plot.ts) for fixed dimensions, labels and color settings. Address the axis listener first. Verify table sorting, brush state and selection after redraw. Plot follows width automatically. The height observer has a separate purpose.
- `showImpact`, `showSkyImpact` and [UI summaries](../../usecases/src/urbane/src/ui/proposal.ts) repeat the threshold classification. Share one Urbane function for loss, gain and unchanged, with explicit handling for missing values and the target. The strict one-percentage-point rule belongs to Urbane.

### UI and application coordination

[Urbane UI](../../usecases/src/urbane/src/ui/workspace.ts) uses `choices`, `bindUrl` and the shared camera codec. [Tab bindings](../../autk-ui/src/interaction/selection.ts) keep the original chart hosts mounted and preserve history behavior. The [proposal editor](../../usecases/src/urbane/src/ui/proposal.ts) uses [summary components](../../autk-ui/src/components/information.ts) for metrics and ordered impact results.

[`Latest`](../../autk-ui/src/coordination/latest.ts) can replace the stale-result counter in `runImpact` if every proposal, target, mode and close action invalidates the request. Keep the app's busy state, weight budget, 250 ms debounce and decision about when to recompute. `linked` is optional for shared selections. Direct callbacks remain appropriate when different levels require different actions.

## Suggested implementation order

1. Lock in the negative-level and resize reproductions as regression tests. Fix height resolution and restore reliable chart-to-map color updates.
2. Pass session IDs across Map and Plot, then refresh chart data without rebuilding fixed configurations. Test reordered features and selected rows.
3. Agree on distance units for scoring. Compare the metric DB approach with cached in-memory samples under the same correctness fixtures. Keep score changes separate from the road search refactor.
4. Consolidate duplicate Urbane field definitions, labels and impact classes. Evaluate optional UI controls and the CSV ingestion alternative only where they simplify the app.

The experiments used temporary probes. No application, library or permanent test changes are part of this review. The comparisons cover membership and specific interactions. They do not measure full-session performance or establish visual parity for every workflow.

The existing Urbane suite passed all 51 tests across nine files with `node_modules/.bin/vitest run usecases/test/urbane`. The separate width-only browser probe failed as described above. The existing suite does not establish that this interaction works after resize.
