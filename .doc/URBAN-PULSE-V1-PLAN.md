# Urban Pulse V1 Implementation Plan

## Scope

Build a browser-only use case in `usecases/src/urban-pulse/` that compares two small, fixed datasets. Load precomputed pulse locations, beats, and ranks. Build heatmaps on demand from the corresponding raw events with `AutkDb.buildHeatmap()` and display them with `AutkMap`. Use built-in and registered `AutkPlot` views. No new direct runtime dependencies, new Autark APIs, or `autk-compute` work are required.

V1 does not compute pulses, reproduce published figures, match the legacy heatmap numerically, accept arbitrary datasets or date ranges, or cache heatmaps by time bin. A lightweight base map, pulse point markers, and static same-origin inputs are sufficient. Existing Autark browser runtime resources still need to load. This plan supersedes the live pulse-generation direction in the feasibility report.

## Decisions to confirm

| Decision | Recommended default | When it matters |
| --- | --- | --- |
| Which data will we use? | **Decided:** Use two synthetic pairs of precomputed pulse JSON and matching raw events for development. No synthetic-data badge or warning is needed in the UI. Real data is a separate follow-up, not a V1 implementation dependency. | No decision needed to start. |
| What is the minimum comparison workflow? | Show the resolutions the exports provide; start with hour of day, add weekday/month views when supplied. Use one shared resolution/time-bin control across maps. For similarity, start with one explicit reference pulse and search the other view over common, aligned beat sequences. Defer multi-reference grouping and scenario comparison. | Confirm before adding UI. No need to decide a generalized search or import API. |
| What should the heatmap represent? | Label it **Event density**, not the original scalar field. Start with nearby-event count, a fixed grid and radius, and a shared fixed color domain and legend in count units. Tune against the chosen small datasets, without per-bin normalization. | Tune after testing real fixtures. No need to choose exact grid dimensions, radius, or palette now. |

## Shared implementation rules

- A dataset pairs `*-features.json` (legacy-shaped pulse data) with a small geotagged timestamped CSV for the overlay. Add an app-owned manifest for dataset IDs, labels, observation coverage, IANA time zones, and asset paths. Treat a missing resolution or unknown observation coverage as missing, not a zero beat. A verified time bin within the observation coverage with no events should yield an empty heatmap. Preserve the legacy bin ordering (Monday first, January first). Use the same local-time convention for the events and pulse exports.
- Give every pulse a stable dataset-qualified ID, deriving one from its source file and record index if needed. Keep feature-index mappings local to each view because `AutkMap` and `AutkPlot` expose index-based selections. Store selection, hover, reference pulse, and current time bin separately in `app.ts`. Brushing or hovering a pulse does not change the heatmap; selecting a time bin does.
- The rendered raster layer is fixed per view. Keep the workspace CRS, extent, dimensions, and color domain stable. Set the DB workspace extent using a stable geometry table before creating any subset. `buildHeatmap()` uses the workspace's cached bounds and rebuilds its internal grid each call; V1 does not change that. Only the current raster and newest requested bin are retained, not a cache of earlier bins.

## Tasks in implementation order

### 1. Load fixture pairs and show two pulse maps

**Goal:** Validate the data contract and app boundary with a working two-view slice. **Spec: short** (manifest and accepted subset of the legacy format).

- Add the use-case entry and catalog link, following [`usecases/README.md`](../usecases/README.md). Add two small synthetic fixture pairs under `usecases/public/data/urban-pulse/`. Include overlapping IDs across datasets, distinct spatial centers, known hour-of-day activity, and one hour with no events in a covered window. Record the fixture provenance in the developer README; no synthetic-data label is required in the app.
- Read and validate the manifest and pulse JSON in `data.ts`. Adapt `latLng` from `[lat, lon]` to GeoJSON `[lon, lat]`; use point markers for V1. Reject invalid coordinates, rank values, or malformed beat arrays with a dataset-specific error. Use local attributed basemap assets if available; do not require remote tiles for the smoke test.
- **Acceptance:** Both maps open with the correct pulse locations and dataset names; malformed pulse data produces a visible error rather than a partial or misleading plot. The new use case opens directly and from the preview index under the configured base path.
- **Verify:** Add `usecases/test/urban-pulse-data.test.ts` for both fixture adapters and invalid input; run `npm test -- usecases/test/urban-pulse-data.test.ts` and `npm run build --workspace=usecases`.

### 2. Add the live heatmap to each fixed raster layer

**Goal:** Recompute from the raw events when the user changes time bins, without rebuilding the map layer. **Spec: short** (DB table lifecycle, bin rules, and stale requests).

- Start with one view on the Task 1 fixture. Load the unfiltered CSV once per view, initialize a fixed extent, and materialize a filtered point table through `AutkDb` for the current bin. Verify the DB setup against the actual empty-bin case before wiring the UI. Use separate workspaces with serialized switching, or independent DB instances if simpler and within budget; never let async work in one view change another's active workspace.
- Use `buildHeatmap()` and `getRaster()`. Load the raster once with `AutkMap.loadCollection()` and apply later results with `updateRaster()`. Use identical grid geometry within a view and a consistent numeric legend across views. When a supported bin is empty, show a zero/transparent band on the same grid. When raw events are missing or do not match the export, disable the overlay and explain why. Recompute revisited bins; do not cache them.
- Coalesce rapid changes and apply only the latest result for each view. Preserve the last valid raster on error, but label it with the bin actually shown so stale values are not presented as current. Provide retry and clean up DB and map resources on disposal.
- **Acceptance:** Two nonempty bins produce different overlays, and switching to the fixture's empty bin clears the overlay without removing its layer. Repeated switches preserve raster bounds and layer identity; overlapping requests cannot apply stale data. Pulse markers and selection remain unchanged.
- **Verify:** Add `usecases/test/urban-pulse-heatmap.test.ts` for bin boundaries, empty results, fixed extents and latest-request handling; run `npm test -- usecases/test/urban-pulse-heatmap.test.ts`. In Chrome/Edge, switch repeatedly among the two nonempty bins and the documented empty bin; record recompute time on the default fixture, including both views.

### 3. Link rank scatterplots to the two maps

**Goal:** Make the precomputed pulse comparisons explorable without custom plot code for rank views. **Spec: none**.

- Use built-in `scatterplot`, with per-resolution rank on x and overall rank on y. Derive the former from the three rank components. Color by dataset. Use `app.ts` to translate brush, map pick, and hover events to shared IDs, then back to indices for each view. Apply the two maps' highlights independently and ignore hover echoes from API updates.
- **Acceptance:** Brushing either dataset's marks highlights the correct pulses on the corresponding map and other rank views. Map selection updates the plots. Switching resolution or reordering plot rows cannot change the identity of the selection.
- **Verify:** Add `usecases/test/urban-pulse-selection.test.ts` with duplicate numeric indices across datasets and reordered/filtered rows; run `npm test -- usecases/test/urban-pulse-selection.test.ts`. Smoke-test brushing, map picking, and clearing.

### 4. Register the beat viewer

**Goal:** Show the characteristic activity line and three-state beat strip for selected pulses. **Spec: short** (row-to-pulse binding and bin interaction).

- Register an app-local plot through `registerPlot()`; draw the function line and beat dots on the same ordered bin axis using the supplied drawing context and native SVG as needed. Bind selectable marks to the rendered rows (`autkMark`); keep decorative marks out of selection. Use normalized values by default and show raw values only when supplied. Expose state by more than color alone and provide a keyboard-accessible shared bin control.
- **Acceptance:** The line and dots align at every bin. A beat can identify both its pulse and time bin; selecting that bin updates the heatmap, while hover only links the highlight. Missing data is distinguishable from zero or no maximum.
- **Verify:** Run `checkPlot()` against the fixture's plot definition and smoke-test a selected pulse with all three beat states. Open the corresponding bin on both maps and confirm the labels and overlay move together.

### 5. Add single-reference similarity and verify the production experience

**Goal:** Complete the minimum search flow and document how to reproduce the demo. **Spec: short** (alignment, distance, and tie rules).

- Compare the reference against the other view using Euclidean distance over the aligned `maxTime`, `sigMaxTime`, and normalized `fn` sequences for common complete resolutions. Do not use rank or geographic distance as a proxy. Exclude candidates without comparable data and label the comparison scope. Use an ordinary scatterplot with distance on x and match order on y; break ties by stable pulse ID. Keep the reference separate from the result selection.
- **Acceptance:** The fixture's known nearest match appears first; selecting a result highlights it and shows its beats. Incompatible datasets show an explicit empty state. The app README explains the data provenance, optional overlay, and how to run and verify V1.
- **Verify:** Add `usecases/test/urban-pulse-similarity.test.ts` with hand-calculated distances, ties, and no-common-resolution cases. Run `npm test -- usecases/test`, `./node_modules/.bin/eslint usecases`, and `npm run build --workspace=usecases`. Start `npm run preview --workspace=usecases` and run the end-to-end smoke flow: open both maps, brush a rank plot, inspect beats, change the heatmap bin, and find the documented nearest pulse.

**First implementation checkpoint:** Complete Tasks 1–2 with the synthetic fixtures. That proves the data contract, browser DB path, and in-place raster update before building the full monitor UI. Real-data sourcing is outside this plan.
