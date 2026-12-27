# Urbane — Urban Development Explorer

Explore Manhattan neighborhoods and buildings with linked indicators. Choose a development site, test a hypothetical replacement, and compare its effects on a target building's outward view or on nearby roads' sky exposure.

## Startup and touch controls

The loading card follows each operation, including each OpenStreetMap layer. The standard Manhattan dataset takes 23 steps. The count tracks operations, which can vary in duration. If a step fails, the card shows its name and the underlying error. Reload the page to start over.

Tap once with a finger or double-click with a mouse or pen to select a neighborhood, development site or view target. Both gestures work on the same device. Twist two fingers to rotate the map or move them up or down together to tilt it.

## Interface design

[Urbane's HTML](main.html) uses the public Autark UI classes. Use the library's spacing, control sizes, input states and typography for standard controls. Reserve [local CSS](main.css) for plot geometry, the sticky name column, building dimensions and impact encodings.

Urbane mounts only the integrated legend. Its workflow and display controls determine layer visibility. On desktop the inspector floats over the map. At widths up to 960 pixels the map display controls sit below the map and above the inspector. Open **Map legend** in its own row between the display controls and the inspector. The legend remains accessible when the inspector is collapsed. Tap **Inspector** at the bottom to access the chart and tabs. Drag the handle or use the arrow keys to switch between partial and expanded heights. The chevron collapses the panel. An explicit open or closed state in the URL overrides the initial layout.

On desktop, the active legend floats at the lower right of the map. The layout reserves space below the inspector for the legend, which stays visible when you close the inspector. In both layouts, Impact mode shows the site and change categories together. The [browser test](../../test/vitest/browser/integration/urbane-scenario-cards.browser.ts) checks that the controls stay in their own regions and the existing editor survives resizing.

[The inspector](src/ui/workspace.ts) attaches shared drawer and tab behavior to existing elements. This keeps plot hosts mounted during navigation. When drawing a footprint, Escape is reserved for canceling the drawing. [The indicator editor](src/ui/indicators.ts) combines `controlRow` and `bindRange` with Urbane's own weight budget and scoring policy.

## Reading the code

Run `make dev APP=usecases OPEN=/src/urbane/main.html` from the repository root. Start with [main.ts](main.ts). It finds the canvas and chart containers, initializes `UrbaneApp`, and connects the controls. The implementation lives in [src/](src/), with controls in [src/ui/](src/ui/) and GPU code in [src/shaders/](src/shaders/).

Files are grouped by responsibility. Start with the row that matches the task you want to change.

| Task | Files under `src/` |
| --- | --- |
| Coordinate the application and manage a proposal session | [app.ts](src/app.ts), [app-scenario.ts](src/app-scenario.ts) |
| Choose datasets, distances, fields and scoring rules | [config.ts](src/config.ts) |
| Load collections, join indicators and query nearby roads | [db.ts](src/db.ts) |
| Prepare CSV observations and road segments | [data.ts](src/data.ts) |
| Calculate weighted scores | [compute-score.ts](src/compute-score.ts) |
| Compare building views and road sky exposure | [compute-impact.ts](src/compute-impact.ts), [compute-sky.ts](src/compute-sky.ts) |
| Render the map, table and parallel coordinates | [map.ts](src/map.ts), [plot.ts](src/plot.ts) |
| Connect controls, URL state and the inspector | [ui.ts](src/ui.ts), [ui/](src/ui/) |

In the **Proposed** view, unchanged buildings and buildings outside the analysis share one light gray. The summary counts only analyzed buildings.

Follow one interaction at a time.

- **Load the map.** In [app.ts](src/app.ts), follow `init` from top to bottom. [db.ts](src/db.ts) loads and joins collections with AutkDb. [data.ts](src/data.ts) splits roads into segments before [compute-sky.ts](src/compute-sky.ts) measures sky exposure. Look for the write back to the database before the neighborhood join. This makes the join use the same segments as the map.
- **Select a neighborhood.** Follow `connectMap` and `updateSelection` in [app.ts](src/app.ts). [map.ts](src/map.ts) and [plot.ts](src/plot.ts) receive the same scored collection. Map and Plot exchange `AutkId[]`. The app uses `getFeature` and `getFeatures` to read selected features by ID.
- **Change the color.** Click a parallel coordinates axis or choose a field in the **Color by** dropdown. Follow `connectColors` in [app.ts](src/app.ts). The app links the field through `linked`, forwards the active layer's palette and domain to Plot, and ignores other layers. `PlotEvent.STYLE_CHANGE` and `MapEvent.STYLE_CHANGE` use Core's `StyleChange`. Plot applies incoming changes silently with `updateStyle`, keeping the brush and selection intact.
- **Import observations.** [ui.ts](src/ui.ts) connects the controls, [ui/workspace.ts](src/ui/workspace.ts) manages shareable display settings and switches tabs. [ui/csv.ts](src/ui/csv.ts) handles the file preview. [data.ts](src/data.ts) parses observations and attaches the joined values to the current features.
- **Test a design.** Start at [ui/proposal.ts](src/ui/proposal.ts), then open [app-scenario.ts](src/app-scenario.ts). Each `ProposalSession` tracks a single visit to the editor. Compare how [compute-impact.ts](src/compute-impact.ts) measures visibility from a building and [compute-sky.ts](src/compute-sky.ts) measures changes along roads. The two `Latest` guards handle different lifetimes. Changing the design invalidates a measurement. The [road search](src/db.ts) stays valid until the user changes analysis or closes the site.

### Trace one weight change

1. In [ui/indicators.ts](src/ui/indicators.ts), `applyScore` waits 250 ms after the last slider change before calling `updateWeights`.
2. [config.ts](src/config.ts) defines the order that the controls, charts, and shader inputs share. In [app.ts](src/app.ts), `updateWeights` calls `prepareWeights` to validate the weights and directions. The app keeps the previous settings until scoring succeeds.
3. In [compute-score.ts](src/compute-score.ts), `prepareScoreRows` builds a temporary `scoreInputs` array for each feature. `computeScore` gives inactive indicators zero weight and binds the array to `vals` in [score.wgsl](src/shaders/score.wgsl).
4. The shader multiplies each value by its weight and adds the products. `attachScores` stores the result in `properties.compute.score`. In `displayScores`, a weight change uses `updateCollection` on both existing plots. A new set of axes requires a new chart configuration. Both paths keep the selected IDs.

Try predicting the score before running the shader. Suppose a neighborhood has normalized values of 0.8 for schools and 0.2 for noise. Give schools a weight of 0.5, give noise a weight of 0.25, enable **Invert** for noise, and set all other weights to zero. The score is `0.8 × 0.5 + (1 − 0.2) × 0.25 = 0.60`. The weight budget allows the remaining 0.25 to go unused.

## Workflow

### 1. Explore neighborhoods

Tap or double-click a neighborhood on the map, select table rows, or brush the parallel coordinates. The map occupies the left column and hides buildings at this level. The charts and table are on the right.

- In the **Data** card, switch between **Indicators** and **Import CSV**. Keep at least two indicators active. Active indicators appear as chart axes and map-color options. Changing an active checkbox, weight, or direction recomputes the score automatically.
- Enable **Invert** when smaller values are preferable. Arrest and noise start inverted.
- The map and selected chart axis start at **Score**. Click an axis, focus it and press Enter or Space, or use **Color by** to change both views.
- **Neighborhoods** toggles the polygons over the OpenStreetMap basemap. They start visible in City and hidden in Local and Impact. An explicit choice follows you between modes and is saved in the URL. **Roads** starts off. Hidden roads still contribute to sky exposure.

### 2. Compare buildings

Open **Local** to load buildings in the selected neighborhoods. The map keeps the current color indicator. If you enable **Neighborhoods**, the polygons provide context while clicks still select buildings. Return to **City** to restore the previous selection.

### 3. Test a proposal

Select one building and open **Impact analysis**. The design, analysis, and results cards replace the exploration controls. Switch between **Existing** and **Proposed** to compare the original site with your design from the same camera position.

1. To keep the footprint, edit **Height (m)** and select **Apply height**. To build on a new footprint, select **Demolish**, set each block’s height, width, and depth under **Geometry**, then select **Draw footprint**. Tap the first vertex or press Enter to finish. Use **Apply changes** to revise the blocks afterward. **Reset** restores the initial proposal on the original footprint.
2. Choose an analysis and select **Compute impact**.
   - **View impact** requires a second building. Tap or double-click it to set the view target. The analysis measures its outward view using nearby Manhattan buildings across neighborhood boundaries. The site stays gold and is excluded from the displayed counts and results.
   - **Sky exposure** reuses the startup road measurements and repeats the sampling with the proposed building. It needs no target. The map shows impact roads regardless of the **Roads** toggle and restores that setting when leaving road analysis.
3. **Proposed** previews the design before you run the analysis. Once the calculation finishes, it shows losses in rust, gains in blue, unchanged roads in light gray, and uncomputed roads in dark gray. **Existing** keeps the original site and neutral colors. Counts include unchanged elements. The scrollable list shows all changed elements in descending order of absolute change. Click a result to highlight it without moving the camera.
4. Return to **Buildings** to discard the proposal and restore the site selection. Editing the proposal invalidates both analyses. Switching analyses keeps completed results and discards pending work. The baseline roads and exploration scores stay intact.

Impact deltas use **percentage points**, not relative percent changes: 19.4% → 9.0% is −10.4 percentage points. Both analyses classify a gain or loss only when the **absolute unrounded change is strictly greater than 1 percentage point**. Values from −1 to +1 inclusive count as unchanged, stay neutral on the map, and do not appear in the impacted-element list; raw computed values are preserved.

The instruction text lets pointer input pass through to the map. On narrow screens a compact selector provides the same workflow steps as the desktop buttons. The startup spinner is anchored independently of message height, with a separately animated ring so changing or wrapping progress text cannot move or restart it.

Typography and spacing are shared across exploration, import controls, scenario cards, and plots: one system-font stack, a small type hierarchy, consistent control heights and corner radii, tabular numerals, and common focus/disabled states. Plot typography overrides are scoped to Urbane and do not change other applications.

## Importing CSV indicators

Open **Data → Import CSV** above parallel coordinates while exploring neighborhoods or buildings. Files stay in the browser. No neighborhood or building key is needed: uploaded records are point observations and use the same spatial predicates as the default datasets.

1. Choose a CSV containing `latitude` and `longitude` in WGS84 (case-insensitive column names).
2. Use **Count observations** (the default), or select **Average** / **Sum** and a numeric column. Set an indicator label and choose **Check data**, then **Add indicator**.
3. The indicator is automatically joined to **both** neighborhoods and all Manhattan buildings, activated in the chart, and selected for map coloring. The report shows coverage at both levels. Repeat to aggregate other numeric columns from the same file.

After validation, `loadCsv` receives a matrix of latitude, longitude, row key, and value. The row key distinguishes coincident observations. Neighborhoods aggregate intersecting points. Buildings aggregate points within **300 projected map units** of their centroid, using the same database query as the built-in point datasets. Results are retained at both levels and attached to each drill-down subset without renumbering features. Normalization uses the current neighborhood or building collection, like the defaults; neighborhood and building scores are not directly comparable. Imported weights and active/color choices carry between levels.

- Limits: 10 MB and 100,000 rows. Invalid or missing coordinates are rejected with the row number; repeated observation keys and coincident points are allowed and counted as separate records. Numeric aggregations reject nonnumeric or infinite values and ignore blank values.
- A zero count is a real zero. An average with no numeric observations stays missing; the table shows No data, parallel-coordinate paths have gaps, and the map does not color missing values as zero. Missing values contribute zero to score even when **lower is better** is selected.
- New indicators start at weight 0. Lower another weight to allocate room and optionally check **Invert** for lower-is-better inputs; the score recomputes on change. Inputs use min–max normalization. Constant columns normalize to 0 (or 1 when inverted). Weights are shared across levels and total at most 1.
- Temporary spatial tables are discarded after computing both levels, without modifying the original source tables. Each metric has its own internal ID and cannot overwrite a default dataset. Failed imports do not install a partial indicator. Imports last for this session only.

Example point file:

```csv
latitude,longitude,measurement
40.711,-74.010,25
40.715,-74.005,40
```

This point-data pipeline does not implement PLUTO tax-lot joins or FAR derivation. Those require a separate lot-based treatment; FAR is not inferred by averaging arbitrary uploaded points.

## Pipeline

1. `db.ts`: load `mnt-administrative-geocode-coastlines.osm.pbf`, `mnt_neighs.geojson` and seven `*_manhattan_clean.csv` files from `public/data`. OSM loading uses `geocodeArea: 'New York'` and `areas: ['Manhattan']`, configured in `config.ts`. Both names refer to complete `boundary=administrative` relations in the regional-snapshot PBF, which also retains coastlines across the New York City bbox.
2. Use `AutkDb.spatialQuery` to count/normalize points per neighborhood and attach neighborhood matches to buildings under `properties.sjoin.matches[].properties.ntaname`.
3. `data.ts`: split OSM LineString/MultiLineString roads at shared source nodes and into balanced edges targeting **125 m**, capped at **150 m**. Lengths are measured in Manhattan's UTM zone (EPSG:32618), not scale-distorted Mercator map units. Short junction connectors remain short; disconnected parts are never joined. Preserve geometry vertices, source attribution, and unique segment IDs. `compute-sky.ts` samples each edge's on-road arc-length midpoint at 1.5 m above ground with **one view pointing straight upward, perpendicular to the map surface** (90° pitch), using a 64 px tile and 90° perspective field of view. Store the visible sky fraction as `compute.skyViewFactor` and persist this segmented network back to the DB, so baseline maps and spatial joins also use segments.
4. Average/normalize road sky fractions per neighborhood. Prepare score inputs from normalized counts and sky exposure, apply the configured inversions, and run a weighted sum in `ComputeGpgpu`.
5. `map.ts` renders neighborhoods/roads/buildings. `plot.ts` creates a linked table and parallel-coordinates plot. `app.ts` coordinates their selections.
6. Drill-down derives `active_buildings` by checking those nested matches against the selected neighborhood names, retaining each building once even when it matches multiple selected neighborhoods. It counts nearby points within **300 projected map units** of building centroids, joins nearby road sky exposure, and recomputes scores. The map and linked plots receive the same selected building collection.
7. Recompute weights in place; drill-up removes the derived buildings layer and restores neighborhood selection.
8. `nearbyBuildings` in [db.ts](src/db.ts) queries building IDs whose bounding boxes overlap the target bounds expanded by 1,500 projected units. [compute-impact.ts](src/compute-impact.ts) uses Core’s `resolveBuildingParts` to identify valid walls. The valid part with the largest bounding box determines the camera center and elevations. Assemble matching baseline and proposal scenes, sample the target outward at eight heights and thirty-six azimuths, and compare WebGPU object sample-hit fractions. Results cover every building in either scene, including the site itself, so no attributable change is dropped. The original site is present only in the baseline; the target is excluded as an occluder. The two runs use the same cameras, and stale runs cannot overwrite a newer scenario.

9. On the first **Sky exposure** request caches projected midpoint coordinates as numeric columns. This avoids clipping or snapping the samples in the map workspace. `AutkDb.rawQuery` runs `ST_DWithin` against the original site polygons, including holes. Samples within **300 ground meters of the site footprint** in EPSG:32618 determine which complete segments [compute-sky.ts](src/compute-sky.ts) analyzes. Reuse their startup baseline and identical on-road midpoint viewpoints, one vertical direction, pitch, and tile size. A long OSM way no longer inherits one sample's color along its full length. Recompute the proposed scene using all Manhattan buildings, replacing only the site. Startup and scenario runs share the coordinate origin of the unchanged baseline building collection. Without a shared origin, changing the road subset can shift GPU rounding and falsely color an identical scene as a small gain/loss. Each segment has a fresh `autkId` and retains its parent road as `properties.sourceAutkId`. The sample and its segment share the same ID, even when OSM way IDs repeat. Missing or invalid results raise an error.

[config.ts](src/config.ts) defines the datasets and default weights. The shared `act` function in [ui.ts](src/ui.ts) reports errors and restores controls in `finally`. The app rejects overlapping data operations and updates the current level or weights only after the required work succeeds.

## Interpretation and limitations

- The area of interest is **Manhattan borough** (OSM relation **8398124**, `admin_level=7`), scoped inside **New York City** (relation **175905**, `admin_level=5`). This is an administrative territory, not just the geographic `Manhattan Island`: other islands and Marble Hill belonging to the borough can legitimately appear.
- The completed administrative PBF replaces the bounding-box workaround. Neighboring boroughs/New Jersey are not additional areas of interest. Roads, parks and water are clipped to the surface; building parts outside or only partially contained in it are discarded without cutting their geometry. Grouped buildings retain their contained parts with updated indices. Fully contained buildings are left untouched to avoid expanding/rebuilding the entire city dataset in DuckDB-Wasm memory.
- Only the active PBF is served from `public/data`; inactive Manhattan extracts were removed. Regeneration uses `scripts/regenerate-manhattan-administrative-pbf.sh` with a complete regional source.
- Coastline reconstruction uses the geocode bbox, independently of borough thematic extraction. The same PBF includes neighboring shores and islands, so the DB can classify all land before calculating water as the Manhattan bbox minus that land. This generated coastal context is marked `properties.generated = 'coastline'`; it can appear outside the administrative polygon but is bounded by its bbox and is not used by the scoring workflow. Explicit OSM lakes/rivers remain in the water layer. Missing or invalid coastal classification warns and never generates presumed sea.
- Area-layer clipping discards linear fragments (including linear channel centerlines). Otherwise the polygon renderer could fill those lines and paint water across island land; the real-data regression checks this and keeps representative Roosevelt/Randall’s Island points dry.
- The active PBF uses one coherent BBBike regional OSM snapshot for administrative geometry, thematic data and coastlines, rather than combining old themes with live boundary/water repairs. Older derived files are preserved but inactive. OSM represents administrative boundaries but is not a legally authoritative government source.

- Score is a **weighted sum**, not automatically divided by the sum of weights. UI weights are limited to a total of at most 1; the seven built-in datasets and sky exposure each start with weight 0.125, totaling 1. Inactive inputs have effective weight zero, so the initial four active indicators can produce a total effective weight below 1.
- Counts are shown in map/plots, while normalized counts feed the score. Normalization is relative to each queried collection, so neighborhood and building scores are not directly comparable.
- Missing inputs default to zero; after inversion this means missing built-in or sky inputs become 1, while missing imported values stay 0. This is retained from the original model and should be reconsidered for scientific use.
- The sky metric uses one straight-up view with a 64 px render tile and 90° perspective field of view. This samples an upward cone, not the full hemisphere, and remains an approximate visible-sky class fraction rather than a cosine-weighted or validated hemispherical sky-view factor. A nearby building can be occluded by other buildings; a distant building can legitimately affect a segment if visible. Segmenting improves spatial attribution; it does not impose an arbitrary distance falloff.
- Neighborhood exposure averages intersecting roads; building exposure averages roads within 300 projected map units of centroids (EPSG:3395). Near Midtown, 300 projected units correspond to about 228 m on the ground. This preserves the original scoring rule. The proposal uses a separate 300 m ground distance in EPSG:32618. See [config.ts](src/config.ts) for each unit and radius. These are proxies, not direct exposure calculations on building surfaces.
- Exploration selections use session IDs. Scenario joins use stable building IDs across collections. Updating weights or changing the chart layout keeps the selected IDs, not the old brush ranges.
- Impact measures the **target's outward view**: cameras sit at the centroid of its main footprint, so a value is the share of sampled directions (8 heights × 36 azimuths) in which a building is visible from the landmark, before and after the proposal. It is presence-based, not pixel coverage: a sliver and a wall filling the view count the same, and values move in steps of 1/36/8 ≈ 0.35 percentage points. A building that stays visible in every direction shows no change even if its visible area changes. It is neither the share of a landmark seen from surrounding windows nor the paper's pixel-count measure.
- Targets need usable geometry and height and must be within 1,500 projected map units of the site. The scene uses the bundled Manhattan geometry, so it can cross neighborhood boundaries but not the dataset's borough extent. Buildings without usable heights render flat and normally score zero.
- Proposals reuse the original ground-contact geometry, including courtyards and disconnected ground parts, and omit elevated-only parts. Upper plates are centered on the original footprint bounds, clipped to the supporting plate, and cannot overhang. The inputs are design assumptions, not verified parcel envelopes, FAR limits, or surveyed terrain. The results do not establish zoning compliance or legal view rights.
- Exact metric parity with the [original Urbane system](https://ui.kpf.com/ieeevast-urbane) would require per-object pixel coverage from `ComputeRender`; the existing object API exposes sample-hit fractions. Road comparison uses `ComputeRender`'s optional shared `coordinateOrigin` to keep baseline/subset precision consistent.
- All weights must be finite and non-negative, with one value per dataset plus sky exposure. **Invert** changes score direction only; chart and map values remain the original normalized indicators.

## Verification

Run these checks from the repository root. The browser and rendering checks require Chrome with WebGPU.

```sh
node_modules/.bin/vitest run usecases/test/vitest/node/unit/urbane usecases/test/vitest/node/large/urbane
npm run test:browser --workspace=usecases -- urbane-
npm run test:webgpu -- urbane-sky-impact.webgpu.ts
npm run test:webgpu -- urbane-road-highlight.webgpu.ts
```

The road-highlight regression reads rendered pixels to verify that list-driven selection is visible for roads and the development site (even on a non-pickable layer), keeps the camera unchanged, and restores building picking when returning to view impact. The sky regression checks lower/taller buildings from both sides, identical scenes, segment-local changes along a subdivided long road, and baseline immutability. Reload the app to regenerate the baseline after changing the road network or sampling configuration; old and new sampling results must not be mixed. The road metric retains startup sampling limitations; it is not a hemispherical exposure or solar-access simulation. The 300 m sample-selection radius is a local reporting scope, not a claim that more distant roads cannot physically be affected.

See [workspace instructions and browser checks](../../README.md).
