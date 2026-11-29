# Urbane — Urban Development Explorer

Explore Manhattan neighborhoods and buildings with linked indicators. Choose a development site, test a hypothetical replacement, and compare how it changes views of a building you choose.

## Workflow

1. Select neighborhoods on the map (double-click), in the table, or by brushing the parallel coordinates. The neighborhood map does not show buildings. The map occupies the left column; parallel coordinates and the table are stacked on the right. Use the separate **Data** card above parallel coordinates to switch between the **Indicators** and **Import CSV** tabs. Each indicator row combines its active checkbox and score weight. Only active indicators appear as chart axes, score inputs, and map-color options. Changing an active checkbox, a weight slider, or an imported **lower is better** option recomputes the score automatically, with slider and direction edits debounced briefly. At least two indicators must stay active. The Data card is available at neighborhood and building levels and hidden during proposal/impact mode.  **Imagery** is enabled by default and loads raster context from OpenStreetMap beneath the vector layers. **Roads** is optional and starts off; hiding roads does not exclude them from sky-exposure computation. Neighborhood colors and the selected parallel-coordinate axis start at **Score**. Clicking an axis or changing **Color by** synchronizes the chart and map, and the building view inherits the current indicator. Turn it off in the map toolbar to use only the bundled vector map.
2. Open the **Buildings** tab to see building-level indicators in the selected neighborhoods. The map shows a loading indicator while building data is prepared. Neighborhood polygons are hidden at this level. The **Neighborhoods** tab restores the previous selection.
3. Select one building and open **View impact**. In the **Design** dock, choose a residential, office, or mixed-use starting design, add or remove blocks and set each block’s use, stories, floor-to-floor height, and plate width and depth, then select **Apply design**. The base uses the original footprint. Upper plate dimensions are percentages of the original footprint bounds, and each plate is clipped to the one below it. The proposal replaces the original; opening **View impact** and switching **Existing / Proposed / Difference** keep the camera fixed. The chart stays visible and **Data table** remains available in the dock. Return to **Buildings** to revert the scenario and restore the site selection.
4. Double-click a different building as the **view target**, then open the **Impact** dock and choose **Compute impact**. This measures changes to views **of** the target from surrounding buildings. The calculation uses a bounded scene drawn from the underlying Manhattan buildings, not just the selected neighborhoods or chart selection. Click a result to locate the corresponding building.

## Importing CSV indicators

Open **Data → Import CSV** above parallel coordinates while exploring neighborhoods or buildings. Files stay in the browser. No neighborhood or building key is needed: uploaded records are point observations and use the same spatial predicates as the default datasets.

1. Choose a CSV containing `latitude` and `longitude` in WGS84 (case-insensitive column names).
2. Use **Count observations** (the default), or select **Average** / **Sum** and a numeric column. Set an indicator label and choose **Check data**, then **Add indicator**.
3. The indicator is automatically joined to **both** neighborhoods and all Manhattan buildings, activated in the chart, and selected for map coloring. The report shows coverage at both levels. Repeat to aggregate other numeric columns from the same file.

Neighborhoods aggregate intersecting points. Buildings aggregate points within **300 m** of their centroid, exactly like the existing point datasets. Results are retained at both levels and attached to each drill-down subset without renumbering features. Normalization uses the current neighborhood or building collection, like the defaults; neighborhood and building scores are not directly comparable. Imported weights and active/color choices carry between levels.

- Limits: 10 MB and 100,000 rows. Invalid or missing coordinates are rejected with the row number; repeated observation keys and coincident points are allowed and counted as separate records. Numeric aggregations reject nonnumeric or infinite values and ignore blank values.
- A zero count is a real zero. An average with no numeric observations stays missing; the table shows No data, parallel-coordinate paths have gaps, and the map does not color missing values as zero. Missing values contribute zero to score even when **lower is better** is selected.
- New indicators start at weight 0. Lower another weight to allocate room and optionally select **lower is better**; the score recomputes on change. Inputs use min–max normalization. Constant columns normalize to 0 (or 1 when inverted). Weights are shared across levels and total at most 1.
- Temporary spatial tables are discarded after computing both levels, without modifying the original source tables. Each metric has its own internal ID and cannot overwrite a default dataset. Failed imports do not install a partial indicator. Imports last for this session only.

Example point file:

```csv
latitude,longitude,measurement
40.711,-74.010,25
40.715,-74.005,40
```

This point-data pipeline does not implement PLUTO tax-lot joins or FAR derivation. Those require a separate lot-based treatment; FAR is not inferred by averaging arbitrary uploaded points.

## Pipeline

1. `data.ts`: load `mnt-administrative-geocode-coastlines.osm.pbf`, `mnt_neighs.geojson` and seven `*_manhattan_clean.csv` files from `public/data`. OSM loading uses `geocodeArea: 'New York'` and `areas: ['Manhattan']`, configured in `config.ts`. Both names refer to complete `boundary=administrative` relations in the regional-snapshot PBF, which also retains coastlines across the New York City bbox.
2. Use `AutkDb.spatialQuery` to count/normalize points per neighborhood and attach neighborhood matches to buildings under `properties.sjoin.matches[].properties.ntaname`.
3. `compute.ts`: run `ComputeRender` from road viewpoints, treating the background as the sky class. Store the visible sky fraction as `compute.skyViewFactor` and persist roads back to the DB.
4. Average/normalize road sky fractions per neighborhood. Prepare score inputs from normalized counts and sky exposure, invert arrest/noise inputs, and run a weighted sum in `ComputeGpgpu`.
5. `map.ts` renders neighborhoods/roads/buildings. `plot.ts` creates a linked table and parallel-coordinates plot. `app.ts` coordinates their selections.
6. Drill-down derives `active_buildings` by checking those nested matches against the selected neighborhood names, retaining each building once even when it matches multiple selected neighborhoods. It counts nearby points within **300 m** of building centroids, joins nearby road sky exposure, and recomputes scores. The map and linked plots receive the same selected building collection.
7. Recompute weights in place; drill-up removes the derived buildings layer and restores neighborhood selection.
8. `impact.ts`: assemble matching baseline and proposal scenes, sample the target outward at eight heights and thirty-six azimuths, and compare WebGPU object sample-hit fractions. Results cover every building in either scene, including the site itself, so no attributable change is dropped. The original site is present only in the baseline; the target is excluded as an occluder. The two runs use the same cameras, and stale runs cannot overwrite a newer scenario.

`config.ts` defines datasets/default weights. `ui.ts` creates sliders and controls, awaits operations, reports interaction errors and restores controls in `finally`. The app also rejects overlapping asynchronous operations; failed data/compute loading does not prematurely change the current level or weights.

## Interpretation and limitations

- The area of interest is **Manhattan borough** (OSM relation **8398124**, `admin_level=7`), scoped inside **New York City** (relation **175905**, `admin_level=5`). This is an administrative territory, not just the geographic `Manhattan Island`: other islands and Marble Hill belonging to the borough can legitimately appear.
- The completed administrative PBF replaces the bounding-box workaround. Neighboring boroughs/New Jersey are not additional areas of interest. Roads, parks and water are clipped to the surface; building parts outside or only partially contained in it are discarded without cutting their geometry. Grouped buildings retain their contained parts with updated indices. Fully contained buildings are left untouched to avoid expanding/rebuilding the entire city dataset in DuckDB-Wasm memory.
- Only the active PBF is served from `public/data`; inactive Manhattan extracts were removed. Regeneration uses `scripts/regenerate-manhattan-administrative-pbf.sh` with a complete regional source.
- Coastline reconstruction uses the geocode bbox, independently of borough thematic extraction. The same PBF includes neighboring shores and islands, so the DB can classify all land before calculating water as the Manhattan bbox minus that land. This generated coastal context is marked `properties.generated = 'coastline'`; it can appear outside the administrative polygon but is bounded by its bbox and is not used by the scoring workflow. Explicit OSM lakes/rivers remain in the water layer. Missing or invalid coastal classification warns and never generates presumed sea.
- Area-layer clipping discards linear fragments (including linear channel centerlines). Otherwise the polygon renderer could fill those lines and paint water across island land; the real-data regression checks this and keeps representative Roosevelt/Randall’s Island points dry.
- The active PBF uses one coherent BBBike regional OSM snapshot for administrative geometry, thematic data and coastlines, rather than combining old themes with live boundary/water repairs. Older derived files are preserved but inactive. OSM represents administrative boundaries but is not a legally authoritative government source.

- Score is a **weighted sum**, not automatically divided by the sum of weights. UI weights are limited to a total of at most 1; the seven built-in datasets and sky exposure each start with weight 0.125, totaling 1. Inactive inputs have effective weight zero, so the initial four active indicators can produce a total effective weight below 1.
- Counts are shown in map/plots, while normalized counts feed the score. Normalization is relative to each queried collection, so neighborhood and building scores are not directly comparable.
- Missing inputs default to zero; after inversion this means missing arrest/noise becomes 1. This is retained from the original model and should be reconsidered for scientific use.
- The sky metric uses one sampled direction and a 64 px render tile. It is an approximate visible-sky class fraction, not a validated hemispherical sky-view factor.
- Neighborhood exposure averages intersecting roads; building exposure averages roads within 300 m of centroids. These are proxies, not direct exposure calculations on building surfaces.
- Exploration selections use source indices; scenario joins use stable building IDs. Updating weights or changing the chart layout keeps the selected IDs, not the old brush ranges.
- Impact measures the **target's outward view**: cameras sit at the centroid of its main footprint, so a value is the share of sampled directions (8 heights × 36 azimuths) in which a building is visible from the landmark, before and after the proposal. It is presence-based, not pixel coverage: a sliver and a wall filling the view count the same, and values move in steps of 1/36/8 ≈ 0.35 percentage points. A building that stays visible in every direction shows no change even if its visible area changes. It is neither the share of a landmark seen from surrounding windows nor the paper's pixel-count measure.
- Targets need usable geometry and height and must be within 1,500 projected map units of the site. The scene uses the bundled Manhattan geometry, so it can cross neighborhood boundaries but not the dataset's borough extent. Buildings without usable heights render flat and normally score zero.
- Proposals reuse the original ground-contact geometry, including courtyards and disconnected ground parts, and omit elevated-only parts. Upper plates are centered on the original footprint bounds, clipped to the supporting plate, and cannot overhang. The inputs are design assumptions, not verified parcel envelopes, FAR limits, or surveyed terrain. The results do not establish zoning compliance or legal view rights.
- Exact metric parity with the [original Urbane system](https://ui.kpf.com/ieeevast-urbane) would require per-object pixel coverage from `ComputeRender`; the existing object API exposes sample-hit fractions. This app does not modify any `autk-*` package.
- All weights must be finite and non-negative, with one value per dataset plus sky exposure.

See [workspace instructions and browser checks](../../README.md).
