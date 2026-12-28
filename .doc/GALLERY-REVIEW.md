# Autark gallery review

December 28, 2026 · MAP01 through MAP17 complete

**55 of 78 examples marked Done.** The [inventory](#example-inventory) marks all DB and Compute examples as complete. The 23 remaining examples are MAP18, PLOT13 and UI01 through UI21.

The baseline is the [upcoming release](RELEASE-NEXT.md), the public workspace exports and their tests. The review separates the live page, the short **API in focus** excerpt and the longer **runnable example**. Short excerpts may assume local variables. A runnable program should work with its stated data, host elements and Vite setup. It can omit secondary features while still teaching the main operation.

| Primary module | Keep | Clarify | Fix | Total |
| --- | ---: | ---: | ---: | ---: |
| Map | 1 | 0 | 0 | 1 |
| Plot | 0 | 1 | 0 | 1 |
| UI | 15 | 5 | 1 | 21 |
| **Total** | **16** | **6** | **1** | **23** |

Each remaining lesson has one recommendation based on its most important finding. **Keep** means its main operation fits the current contract. **Clarify** covers wording, units and teaching improvements. **Fix** covers a wrong result, a broken sample or a concrete mismatch with the advertised operation.

## First fixes

### Reproducibility of the displayed programs

In the December 23 review, **12 distinct lessons** failed strict TypeScript or browser startup for the default copy. Eight failed type checking and six failed startup, with PLOT11 and PLOT12 in both groups. The 18 alternate copies added one startup failure, PLOT07 roads. Type checking alone missed four default failures. The shared generators are [source.ts](../gallery/source.ts) and [code.ts](../gallery/code.ts).

| IDs | Strict TypeScript | Browser startup | Correction |
| --- | --- | --- | --- |
| MAP04 | Missing symbol | Starts | Fixed. The [copied program test](../gallery/test/playwright/e2e/building-picking.spec.ts) exercises the first click. |
| MAP05 | Wrong ID type | Starts | Fixed. The runnable example keeps hidden IDs in a `Set<AutkId>`. The [browser test](../gallery/test/playwright/e2e/building-hiding.spec.ts) checks the next selection after restoring. |
| MAP06 | Nullable geometry | Starts | Fixed. The [camera test](../gallery/test/playwright/e2e/camera.spec.ts) checks the standalone TypeScript and verifies the zoom. |
| COMPUTE02 | No matching render overload | Starts | Fixed. The [standalone program](../gallery/source.ts) checks both vector collections before computing the sky percentage for each road. |
| COMPUTE03 | No matching render overload | Starts | Fixed. The [prepared scene](../gallery/scripts/prepare-window-scene.mjs) supplies the Battery Maritime Building and its surroundings. The [browser test](../gallery/test/playwright/e2e/compute.spec.ts) compares the standalone window scores with the panel mean. |
| COMPUTE04 | No matching render overload | Starts | Fixed. The [standalone program](../gallery/source.ts) loads the prepared scene and reports each visible building’s `sampleRatio` from one rooftop point. |
| PLOT11 | Duplicate identifier | Transform fails | Fixed. The copy compares duration shares by airport using grouped bars from the trip CSV. |
| PLOT12 | Missing symbol | Reference error | Fixed. Both scatterplots use the same domains for a single route. |
| PLOT07 | Pass | Missing attribute | Fixed. Both variants teach daily event binning directly from the CSV. Spatial joins are specific to the live page. |
| MAP11, MAP13, MAP14 | Pass | Empty building mesh | Fixed. The [copied program test](../gallery/test/playwright/e2e/imagery-overlay.spec.ts) verifies that the three examples show Niterói parks with imagery, imagery and terrain, or terrain alone. |

Other teaching mismatches are worth fixing alongside those programs.

- **UI02** uses `linked<number[]>` in the short excerpt. The live and longer programs already use `linked<AutkId[]>`. **UI01–UI03** include a loading label in the generated markup but remove the shared runner that updates it. Finish the status update in the standalone wrapper.
- **UI08** already uses stable neighborhood codes and normalized brush dimensions. Show the actual codec in the short excerpt. Keep historical pixel links readable. A future data-domain lesson can teach how to restore a numerical interval after a scale change.

## Example inventory

The first module in the [catalog](../gallery/catalog.ts) determines each example’s section, code and directory. Search the Gallery by code, such as MAP01, or by a previous code, such as D01. The extra [timeseries page](../gallery/src/autk-plot/timeseries-click.html) redirects to PLOT07.

### autk-db · 9 of 9 done

| Example | Code | Live example | Status | Review notes |
| --- | --- | --- | --- | --- |
| DB01 · Import into database workspaces | [TypeScript](../gallery/src/autk-db/db01.ts) | [Open](http://localhost:5173/src/autk-db/db01.html) | ✅ Done | Each workspace keeps its own table when readers switch cities. |
| DB02 · Load CSV and JSON map layers | [TypeScript](../gallery/src/autk-db/db02.ts) | [Open](http://localhost:5173/src/autk-db/db02.html) | ✅ Done | The example loads coordinate columns and WKT from CSV and WKT from JSON. |
| DB03 · Load raster layers | [TypeScript](../gallery/src/autk-db/db03.ts) | [Open](http://localhost:5173/src/autk-db/db03.html) | ✅ Done | Nearest-neighbor sampling preserves land-cover class colors. |
| DB04 · Load OpenStreetMap from PBF | [TypeScript](../gallery/src/autk-db/db04.ts) | [Open](http://localhost:5173/src/autk-db/db04.html) | ✅ Done | The local PBF supports a bounding box, a named place and custom tags. |
| DB05 · Join points to areas | [TypeScript](../gallery/src/autk-db/db05.ts) | [Open](http://localhost:5173/src/autk-db/db05.html) | ✅ Done | The map shows the number of points in each polygon. |
| DB06 · Chain spatial joins | [TypeScript](../gallery/src/autk-db/db06.ts) | [Open](http://localhost:5173/src/autk-db/db06.html) | ✅ Done | Switching between the two counts reuses the joined collection. |
| DB07 · Find nearby features | [TypeScript](../gallery/src/autk-db/db07.ts) | [Open](http://localhost:5173/src/autk-db/db07.html) | ✅ Done | Readers can compare distances to centroids and to the nearest point on each geometry. |
| DB08 · Build a density heatmap | [TypeScript](../gallery/src/autk-db/db08.ts) | [Open](http://localhost:5173/src/autk-db/db08.html) | ✅ Done | Readers can vary grid resolution, search radius and Gaussian smoothing independently. |
| DB09 · Explore Manhattan taxi flows | [TypeScript](../gallery/src/autk-db/db09.ts) | [Open](http://localhost:5173/src/autk-db/db09.html) | ✅ Done | The runnable example uses named selections to query hourly trips in either direction. |

### autk-compute · 17 of 17 done

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| COMPUTE01 · Compute attributes on the GPU | [TypeScript](../gallery/src/autk-compute/compute01.ts) | [Open](http://localhost:5173/src/autk-compute/compute01.html) | ✅ Done | Switching inputs leaves one legend and one attribution block. Road lengths use local projected meters. The standalone program computes compactness for 38 neighborhoods with Compute alone. |
| COMPUTE02 · Estimate sky visibility | [TypeScript](../gallery/src/autk-compute/compute02.ts) | [Open](http://localhost:5173/src/autk-compute/compute02.html) | ✅ Done | One 90° view looks straight up from each road centroid. The map and standalone program report the percentage of sky pixels in that view. Only buildings with usable heights obstruct the sky. |
| COMPUTE03 · Score views from building windows | [TypeScript](../gallery/src/autk-compute/compute03.ts) | [Open](http://localhost:5173/src/autk-compute/compute03.html) | ✅ Done | Both programs sample ten levels per facade and three directions per window. The ground excludes parks and water. The panel and code share weights of 20% water, 35% parks and 45% sky. |
| COMPUTE04 · Measure building visibility | [TypeScript](../gallery/src/autk-compute/compute04.ts) | [Open](http://localhost:5173/src/autk-compute/compute04.html) | ✅ Done | The map shows how often each building appears across 36 directions per sampled height. Changing or clearing the selection invalidates pending results. The standalone program samples one rooftop point. |
| COMPUTE05 · Where can you see One World Trade Center? | [TypeScript](../gallery/src/autk-compute/compute05.ts) | [Open](http://localhost:5173/src/autk-compute/compute05.html) | ✅ Done | Compare two target rays per named street sample in UTM 18N. The profile highlights the first obstruction on each ray. The standalone example reproduces the Church Street roof obstruction at 67 m. |
| COMPUTE06 · Measure street shade with shadow mapping | [TypeScript](../gallery/src/autk-compute/compute06.ts) | [Open](http://localhost:5173/src/autk-compute/compute06.html) | ✅ Done | Directional shadow maps estimate shade every 15 minutes. The standalone example compares total and continuous shade on Fletcher Street. |
| COMPUTE07 · Measure building pixel coverage | [TypeScript](../gallery/src/autk-compute/compute07.ts) | [Open](http://localhost:5173/src/autk-compute/compute07.html) | ✅ Done | Place the observer on the map to color buildings by pixel coverage. Sort by coverage or view count. The standalone example reports pixel totals for one Fletcher Street viewpoint. |
| COMPUTE08 · Aggregate features by group | [TypeScript](../gallery/src/autk-compute/compute08.ts) | [Open](http://localhost:5173/src/autk-compute/compute08.html) | ✅ Done | Link the 975 mapped crashes to groups of the full 1,000 reports using source IDs. The standalone example sums injuries by borough and across the sample. |
| COMPUTE09 · Discover urban mobility patterns | [TypeScript](../gallery/src/autk-compute/compute09.ts) | [Open](http://localhost:5173/src/autk-compute/compute09.html) | ✅ Done | Cluster 135,486 TaxiVis trips by speed, duration and circuity. Compare profiles by neighborhood and pickup hour. The standalone pipeline uses duration and fare. |
| COMPUTE10 · Map taxi fare prediction errors | [TypeScript](../gallery/src/autk-compute/compute10.ts) | [Open](http://localhost:5173/src/autk-compute/compute10.html) | ✅ Done | Compare three regressions on the same test rides. Map mean bias by destination and compare absolute errors locally. The minimal program fits a duration model and predicts five held-out fares. |
| COMPUTE11 · Compute with overlapping feature sets | [TypeScript](../gallery/src/autk-compute/compute11.ts) | [Open](http://localhost:5173/src/autk-compute/compute11.html) | ✅ Done | Compare exclusive and shared trips across departure windows. The map filters the route. Windows with fewer than 30 trips stay out of the ranking. The standalone example averages two overlapping JFK windows. |
| COMPUTE12 · Which buildings block waterfront views? | [TypeScript](../gallery/src/autk-compute/compute12.ts) | [Open](http://localhost:5173/src/autk-compute/compute12.html) | ✅ Done | Ray casting ranks the first and all distinct blockers across five shoreline targets. The standalone program counts buildings along rays from Fletcher Street to the East River. |
| COMPUTE13 · Map similar parking complaint patterns | [TypeScript](../gallery/src/autk-compute/compute13.ts) | [Open](http://localhost:5173/src/autk-compute/compute13.html) | ✅ Done | Select a ZIP area to map cosine similarity across 97 hourly profiles. The rankings link to the chart. The minimal program compares two profiles with ZIP code 11205. |
| COMPUTE14 · Measure spatial autocorrelation | [TypeScript](../gallery/src/autk-compute/compute14.ts) | [Open](http://localhost:5173/src/autk-compute/compute14.html) | ✅ Done | The map and scatterplot share the neighbor graph used by Moran’s I. The minimal program builds edge adjacency from the Manhattan grid and runs the built-in algorithm. |
| COMPUTE15 · Estimate pickup density | [TypeScript](../gallery/src/autk-compute/compute15.ts) | [Open](http://localhost:5173/src/autk-compute/compute15.html) | ✅ Done | Compare Gaussian densities at the same grid cell across three bandwidths. The minimal program queries two pickup locations with `gpu.kernelDensity`. |
| COMPUTE16 · Find the nearest pharmacy | [TypeScript](../gallery/src/autk-compute/compute16.ts) | [Open](http://localhost:5173/src/autk-compute/compute16.html) | ✅ Done | Compare paths to two pharmacies across 3,261 Salzburg junctions. A simulated footbridge closure changes the nearest pharmacy at 39 junctions. The minimal program reports one network distance. |
| COMPUTE17 · Predict long taxi rides | [TypeScript](../gallery/src/autk-compute/compute17.ts) | [Open](http://localhost:5173/src/autk-compute/compute17.html) | ✅ Done | Select a calibration bubble to map its pickups or a neighborhood to compare its rates with Manhattan. Predictions retain trip IDs and attributes. The minimal program predicts five probabilities. |

### autk-map · 17 of 18 done

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| MAP01 · Load map layers from a file | [TypeScript](../gallery/src/autk-map/map01.ts) | [Open](http://localhost:5173/src/autk-map/map01.html) | ✅ Done | Map loads the neighborhood polygons, boundaries and centers directly from their GeoJSON files. |
| MAP02 · Reproject a GeoJSON layer | [TypeScript](../gallery/src/autk-map/map02.ts) | [Open](http://localhost:5173/src/autk-map/map02.html) | ✅ Done | The panel shows the EPSG:4326 input and the center coordinates in meters for EPSG:3395 or EPSG:3857. |
| MAP03 · Render mixed geometries | [TypeScript](../gallery/src/autk-map/map03.ts) | [Open](http://localhost:5173/src/autk-map/map03.html) | ✅ Done | One GDACS bulletin supplies the position, track and polygons. Hover resolves track segments and time markers by ID. |
| MAP04 · Select features | [TypeScript](../gallery/src/autk-map/map04.ts) | [Open](http://localhost:5173/src/autk-map/map04.html) | ✅ Done | A single click toggles a building. The panel separates reported heights from floor-based estimates using the tallest valid part. |
| MAP05 · Hide and restore features | [TypeScript](../gallery/src/autk-map/map05.ts) | [Open](http://localhost:5173/src/autk-map/map05.html) | ✅ Done | Click once to select a building. Restore all clears the hidden IDs and shows every building again. |
| MAP06 · Navigate and animate the camera | [TypeScript](../gallery/src/autk-map/map06.ts) | [Open](http://localhost:5173/src/autk-map/map06.html) | ✅ Done | The tour uses `map.layerManager.origin`. The runnable example zooms in on Manhattan neighborhoods over two seconds. |
| MAP07 · Color by category and value | [TypeScript](../gallery/src/autk-map/map07.ts) | [Open](http://localhost:5173/src/autk-map/map07.html) | ✅ Done | The map and both code panels use the same color scale and attribute for boroughs, eight area classes, and the two continuous area scales. |
| MAP08 · Apply map style presets | [TypeScript](../gallery/src/autk-map/map08.ts) | [Open](http://localhost:5173/src/autk-map/map08.html) | ✅ Done | Switch between the five built-in style presets on the same Venice map. |
| MAP09 · Adjust layer render properties | [TypeScript](../gallery/src/autk-map/map09.ts) | [Open](http://localhost:5173/src/autk-map/map09.html) | ✅ Done | The API excerpt shows a single call to update district opacity and borders. |
| MAP10 · Load imagery tiles | [TypeScript](../gallery/src/autk-map/map10.ts) · [tiles-example.ts](../gallery/src/autk-map/tiles-example.ts) | [Open](http://localhost:5173/src/autk-map/map10.html) | ✅ Done | Switch imagery providers and compare the overview and tilted views. The API excerpt shows only the tile load. |
| MAP11 · Overlay vectors on imagery | [TypeScript](../gallery/src/autk-map/map11.ts) · [osm-layers-pbf-basemap.ts](../gallery/src/autk-map/osm-layers-pbf-basemap.ts) · [osm-layers-pbf-example.ts](../gallery/src/autk-map/osm-layers-pbf-example.ts) | [Open](http://localhost:5173/src/autk-map/map11.html) | ✅ Done | The excerpt and runnable example overlay parks from the local Niterói PBF on OpenStreetMap imagery. |
| MAP12 · Drape imagery over terrain | [TypeScript](../gallery/src/autk-map/map12.ts) · [terrain-example.ts](../gallery/src/autk-map/terrain-example.ts) · [tiles-example.ts](../gallery/src/autk-map/tiles-example.ts) | [Open](http://localhost:5173/src/autk-map/map12.html) | ✅ Done | Switch imagery providers and compare the overview and tilted views of the terrain without loading vector data. |
| MAP13 · Combine imagery, vectors and terrain | [TypeScript](../gallery/src/autk-map/map13.ts) · [osm-layers-pbf-basemap.ts](../gallery/src/autk-map/osm-layers-pbf-basemap.ts) · [osm-layers-pbf-example.ts](../gallery/src/autk-map/osm-layers-pbf-example.ts) | [Open](http://localhost:5173/src/autk-map/map13.html) | ✅ Done | The excerpt and runnable example add streamed terrain to the same imagery and Niterói parks as MAP11. |
| MAP14 · Show vectors on streamed terrain | [TypeScript](../gallery/src/autk-map/map14.ts) · [osm-layers-pbf-basemap.ts](../gallery/src/autk-map/osm-layers-pbf-basemap.ts) · [osm-layers-pbf-example.ts](../gallery/src/autk-map/osm-layers-pbf-example.ts) | [Open](http://localhost:5173/src/autk-map/map14.html) | ✅ Done | The excerpt and runnable example show Niterói parks on streamed terrain without loading imagery. |
| MAP15 · Show vectors on local terrain | [TypeScript](../gallery/src/autk-map/map15.ts) | [Open](http://localhost:5173/src/autk-map/map15.html) | ✅ Done | The excerpt and runnable example show Niterói parks on terrain from the local elevation GeoTIFF. |
| MAP16 · Explore satellite image bands | [TypeScript](../gallery/src/autk-map/map16.ts) | [Open](http://localhost:5173/src/autk-map/map16.html) | ✅ Done | Compare four Sentinel-2 bands above Manhattan. The [browser test](../gallery/test/playwright/e2e/numeric-tiles.spec.ts) checks the original pixel values, cached band changes and the blend over parks and water. |
| MAP17 · Select imagery tiles | [TypeScript](../gallery/src/autk-map/map17.ts) | [Open](http://localhost:5173/src/autk-map/map17.html) | ✅ Done | Save a region in Niterói, zoom in to remove one tile and restore the saved region. The [browser test](../gallery/test/playwright/e2e/select-tiles.spec.ts) checks the fixed zoom-15 grid at 1× and 2× display densities. |
| MAP18 · Select numeric raster tiles | [TypeScript](../gallery/src/autk-map/map18.ts) | [Open](http://localhost:5173/src/autk-map/map18.html) | Keep | Preserve a tile selection across raster bands. |

### autk-plot · 12 of 13 done

PLOT01 through PLOT12 loaded in Chrome. Each **API in focus** uses at most four lines. The [PLOT01 test](../gallery/test/playwright/e2e/linked-bars.spec.ts) and [PLOT02–PLOT12 tests](../gallery/test/playwright/e2e/plot-examples.spec.ts) run the copied programs on blank pages. PLOT09 needs a map to demonstrate linked selection. The other copies draw only the relevant plots. The assessments below refer to the live pages.

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| PLOT01 · Compare categories with bars | [TypeScript](../gallery/src/autk-plot/plot01.ts) | [Open](http://localhost:5173/src/autk-plot/plot01.html) | ✅ Done | The 13 district bars show shares of total area. Selecting a neighborhood highlights its contribution to the district bar. |
| PLOT02 · Explore with a scatterplot | [TypeScript](../gallery/src/autk-plot/plot02.ts) | [Open](http://localhost:5173/src/autk-plot/plot02.html) | ✅ Done | The chart and copy convert the source area and perimeter to km² and km. Hovering in either view shows the neighborhood and measurements. Brushing highlights the matching neighborhoods. |
| PLOT03 · Show partial selections in a histogram | [TypeScript](../gallery/src/autk-plot/plot03.ts) | [Open](http://localhost:5173/src/autk-plot/plot03.html) | ✅ Done | The live and standalone histograms show all ten area ranges in km². Hovering over a bar shows its range and neighborhood count. Brushing highlights the matching neighborhoods on the map. |
| PLOT04 · Trace a heat matrix cell | [TypeScript](../gallery/src/autk-plot/plot04.ts) | [Open](http://localhost:5173/src/autk-plot/plot04.html) | ✅ Done | Both versions use km² and km. The legend shows neighborhood counts per cell. Hovering reveals both ranges and the count, and clicking selects those neighborhoods on the map. |
| PLOT05 · Inspect records in a table | [TypeScript](../gallery/src/autk-plot/plot05.ts) | [Open](http://localhost:5173/src/autk-plot/plot05.html) | ✅ Done | Both tables display area in km² and perimeter in km to two decimal places. Sorting uses the unrounded values. Selecting a row after sorting highlights the corresponding neighborhood on the map. |
| PLOT06 · Brush parallel axes | [TypeScript](../gallery/src/autk-plot/plot06.ts) | [Open](http://localhost:5173/src/autk-plot/plot06.html) | ✅ Done | The axes show area in km², perimeter in km and district codes as categories. Hovering over a neighborhood or line shows its name, measurements and district. Dragging along an axis highlights matching neighborhoods on the map. |
| PLOT07 · Explore noise reports over time | [TypeScript](../gallery/src/autk-plot/plot07.ts) | [Open](http://localhost:5173/src/autk-plot/plot07.html) | ✅ Done | Both views preserve all 31 New York calendar dates in March. Each report counts once per road segment within 200 projected meters of its geometry. The [regression test](../gallery/test/playwright/e2e/plot-examples.spec.ts) checks daily counts across layer changes. |
| PLOT08 · Compare with a box plot | [TypeScript](../gallery/src/autk-plot/plot08.ts) | [Open](http://localhost:5173/src/autk-plot/plot08.html) | ✅ Done | The box plot fills the panel and shows neighborhood areas in km² for all 13 districts. Hovering over a box shows the district, neighborhood count and median. MN64 appears as a line because it contains only Central Park. |
| PLOT09 · Link two charts to the map | [TypeScript](../gallery/src/autk-plot/plot09.ts) | [Open](http://localhost:5173/src/autk-plot/plot09.html) | ✅ Done | Selecting points or bars highlights the same neighborhoods across views while keeping the full distribution visible. The charts show area in km² and perimeter in km. Both limits of each histogram interval fit on narrow screens. |
| PLOT10 · Annotate multiple series | [TypeScript](../gallery/src/autk-plot/plot10.ts) | [Open](http://localhost:5173/src/autk-plot/plot10.html) | ✅ Done | Both charts link selections by report ID. Hovering over a point shows the local hour and reports per day. The reference line averages all 744 hours across 31 days, giving 3.41 reports per hour. |
| PLOT11 · Update grouped bars | [TypeScript](../gallery/src/autk-plot/plot11.ts) | [Open](http://localhost:5173/src/autk-plot/plot11.html) | ✅ Done | Click a Midtown zone or use the arrows to change destinations. The hourly profile and its ID index update together. Hover shows the local hour and median trip time. Dragging across hours compares both airports. |
| PLOT12 · Fit trends in scatterplots | [TypeScript](../gallery/src/autk-plot/plot12.ts) | [Open](http://localhost:5173/src/autk-plot/plot12.html) | ✅ Done | The map and arrow controls change the route. Both scatterplots share scales and trip IDs with the hourly chart. Clicking a bar after a linked highlight starts a fresh selection for that hour. |
| PLOT13 · Brush charts by touch | [TypeScript](../gallery/src/autk-plot/plot13.ts) | [Open](http://localhost:5173/src/autk-plot/plot13.html) | Clarify | The touch lesson uses simulated traffic. Review its data separately. |

### autk-ui · 21

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| UI01 · Save map settings in the URL | [TypeScript](../gallery/src/autk-ui/ui01.ts) | [Open](http://localhost:5173/src/autk-ui/ui01.html) | Clarify | The hash model distinguishes settings pushed to history from camera updates. Clear the standalone loading label. |
| UI02 · Link a map and plot without echoes | [TypeScript](../gallery/src/autk-ui/ui02.ts) | [Open](http://localhost:5173/src/autk-ui/ui02.html) | Fix | The live channels use AutkId arrays. Correct the number array in the focus excerpt. Brush reload worked. |
| UI03 · Run queries only when a brush ends | [TypeScript](../gallery/src/autk-ui/ui03.ts) | [Open](http://localhost:5173/src/autk-ui/ui03.html) | Clarify | Brush-end gating and Latest fit the simulated request. The brush reappeared on reload. Label the total area unit and clear the standalone loading label. |
| UI04 · Add a slide-in drawer over a map | [TypeScript](../gallery/src/autk-ui/ui04.ts) | [Open](http://localhost:5173/src/autk-ui/ui04.html) | Clarify | The drawer resolves IDs correctly. Give area and perimeter units and describe the latter as a sum of perimeters. |
| UI05 · Organize linked charts with tabs | [TypeScript](../gallery/src/autk-ui/ui05.ts) | [Open](http://localhost:5173/src/autk-ui/ui05.html) | Keep | Tabs and gridLayout are the lesson. The scatter brush reappeared on reload. A full workspace is unnecessary. |
| UI06 · Arrange a map and stacked panels | [TypeScript](../gallery/src/autk-ui/ui06.ts) | [Open](http://localhost:5173/src/autk-ui/ui06.html) | Keep | Linked panels use stable saved keys. The scatter brush reappeared on reload. |
| UI07 · Add popovers and modals over a map | [TypeScript](../gallery/src/autk-ui/ui07.ts) | [Open](http://localhost:5173/src/autk-ui/ui07.html) | Keep | Floating controls illustrate a popover and modal with a shared map. Keep the simpler composition. |
| UI08 · Restore camera, brush, and layers | [TypeScript](../gallery/src/autk-ui/ui08.ts) | [Open](http://localhost:5173/src/autk-ui/ui08.html) | Clarify | The saved codes and normalized rectangle survived reload. Show the real neighborhoodSelection codec in the excerpt. |
| UI09 · Edit a layer with native fields | [TypeScript](../gallery/src/autk-ui/ui09.ts) | [Open](http://localhost:5173/src/autk-ui/ui09.html) | Keep | The fields share one model and correctly express the dependency between visibility and labels. |
| UI10 · Share filters across controls | [TypeScript](../gallery/src/autk-ui/ui10.ts) | [Open](http://localhost:5173/src/autk-ui/ui10.html) | Keep | Multiple controls bind to the same mode and layer fields. A local model isolates synchronization. |
| UI11 · Build an inspector from small summaries | [TypeScript](../gallery/src/autk-ui/ui11.ts) | [Open](http://localhost:5173/src/autk-ui/ui11.html) | Keep | District selection changes a summary and the disclosure exposes a comparison table. |
| UI12 · Navigate a workspace with the keyboard | [TypeScript](../gallery/src/autk-ui/ui12.ts) | [Open](http://localhost:5173/src/autk-ui/ui12.html) | Keep | Shared commands drive menu and dropdown navigation. Preserve the explicit keyboard exercise. |
| UI13 · Explain loading, errors and empty results | [TypeScript](../gallery/src/autk-ui/ui13.ts) | [Open](http://localhost:5173/src/autk-ui/ui13.html) | Clarify | The error branch also displays the empty state. Keep the retry action but distinguish a failed request from a successful empty query. |
| UI14 · Keep existing controls mounted | [TypeScript](../gallery/src/autk-ui/ui14.ts) | [Open](http://localhost:5173/src/autk-ui/ui14.html) | Keep | Existing elements stay mounted through field, range, segmented and tab bindings. |
| UI15 · Attach behavior to existing overlays | [TypeScript](../gallery/src/autk-ui/ui15.ts) | [Open](http://localhost:5173/src/autk-ui/ui15.html) | Keep | Public drawer, modal and popover bindings teach integration with existing markup. |
| UI16 · Compose a custom picker | [TypeScript](../gallery/src/autk-ui/ui16.ts) | [Open](http://localhost:5173/src/autk-ui/ui16.html) | Keep | Positioning, focus trapping and dismissal demonstrate composition below the standard picker level. |
| UI17 · Reflow a responsive inspector | [TypeScript](../gallery/src/autk-ui/ui17.ts) | [Open](http://localhost:5173/src/autk-ui/ui17.html) | Keep | The responsive grid illustrates snapping, resizing and collapse without requiring a map. |
| UI18 · Adapt controls to available space | [TypeScript](../gallery/src/autk-ui/ui18.ts) | [Open](http://localhost:5173/src/autk-ui/ui18.html) | Keep | Compact selections, overflow and stored sizes address different container widths. |
| UI19 · Move panels between regions | [TypeScript](../gallery/src/autk-ui/ui19.ts) | [Open](http://localhost:5173/src/autk-ui/ui19.html) | Keep | Moving and restoring the same panel preserves the note. The browser test also checks mobile layout. |
| UI20 · Compose a map workspace | [TypeScript](../gallery/src/autk-ui/ui20.ts) | [Open](http://localhost:5173/src/autk-ui/ui20.html) | Keep | The public map control models feed workspace panels. The browser test covers the legend, tool activation and mobile mode. |
| UI21 · Edit and compare a building proposal | [TypeScript](../gallery/src/autk-ui/ui21.ts) | [Open](http://localhost:5173/src/autk-ui/ui21.html) | Keep | Local draft validation, comparison and navigation are sufficient for this inspector lesson. |

## Coverage of recent capabilities

The strongest migration examples are COMPUTE11 for overlapping feature sets, COMPUTE12 for resolving GPU counters back to features, COMPUTE14 and COMPUTE16 for ID-based graphs, UI08 for historical links, and UI17–UI21 for responsive workspaces and inspectors. PLOT05 and MAP03 show why identities matter even in a small example. Preserve the standalone Map lessons, the UI-only controls and the Compute exercises without Map.

The following are candidates for **new, separate lessons**, ordered by how directly they address migration questions. An omission here has no effect on an existing example’s rating.

| Priority | Smallest useful exercise | Current reference |
| --- | --- | --- |
| 1 | Identify three features, reorder two of them and resolve the same selection in both views. Show how a saved domain key differs from a session ID. | [Core identity](../autk-core/src/feature-identity.ts) and [UI08 codec](../gallery/src/autk-ui/brush-state.ts) |
| 2 | Restore a numeric brush after a domain change using data bounds. Contrast that result with a normalized rectangle on the original fixed domain. | [Plot brush contract](../autk-plot/README.md#restoring-a-brush) and [Chronicles](../usecases/src/chronicles/lot-filter-plots.ts#L63) |
| 3 | Apply one parsed filter in memory and to a DB export. In a separate exercise, preview a property edit and persist it by ID. | [Core filters and edits](../autk-core/README.md#filtering-records) and [DB edits](../autk-db/README.md#property-edits) |
| 4 | Change the stacking order of two 2D layers without reloading. Keep a completed boundary visible while drawing its replacement in a separate drawing example. | [Map order](../autk-map/README.md#layer-order-and-elevation) and [Pulse](../usecases/src/pulse/map.ts#L162) |
| 5 | Register one transform and verify its contributing IDs. Then offer a separate custom plot example. | [Plot extension API](../autk-plot/README.md#extending-autk-plot) and [Chronicles](../usecases/src/chronicles/parcel-history-plot.ts#L111) |

There is no Core section in the [catalog](../gallery/catalog.ts). A Core-only identity lesson would justify one. UI20 uses the public `@urban-toolkit/autk/map-ui` entry point. Include that installation detail when describing how to run the example independently.

## Gallery-wide maintenance

- **Use a single source for the live operation and its displayed code.** The manual [focus excerpts](../gallery/code.ts) and [programs](../gallery/source.ts) can drift independently. COMPUTE17 reuses its focus call in the minimal program. Keep the excerpts short, give the longer program its actual imports and host requirements, and avoid rewriting imports with exact string matches.
- **Test what readers copy.** Extend the [UI source test](../gallery/test/vitest/node/integration/ui-examples.test.ts) to every default and variant. Type-check the final strings using published declaration entry points. Run them with the documented HTML and data, assert one visible output and exercise the main operation. Checking only imports misses callback errors, incorrect metrics and stale indexes.
- **Test transitions.** The [Compute tests](../gallery/test/playwright/e2e/compute.spec.ts) cover input changes, window scores and delayed visibility results after switching or clearing a selection. Keep the independent references separate from the implementation.
- **Make startup requirements visible.** The five tile-service notices are useful. DuckDB also fetched extensions from `extensions.duckdb.org` during this review. Explain that local PBF data eliminates Overpass requests while first-run initialization can still need network access.
- **Label inherited measurements.** Several UI panels reuse `shape_area` or `shape_leng`. The [NYC 2020 NTA metadata](https://s-media.nyc.gov/agencies/dcp/assets/files/pdf/data-tools/bytes/nynta2020_metadata.pdf) identifies EPSG:2263. The source attributes use square US survey feet and US survey feet, respectively. See [PLOT02](../gallery/src/autk-plot/plot02.ts) for the metric conversion. Projecting coordinates does not convert source attributes. The display-height fallback used for context in several maps should never be interpreted as a measured building height.
- **Help readers find individual lessons.** Include IDs in search and add a few public API names to the searchable topics outside Compute. Keep filtering by the primary module. Stable IDs make a review, bug report or lesson plan easier to follow.

## Verification and limits

**December 24 DB follow-up.** All 27 Gallery tests passed, including 23 Playwright tests, two Node tests and two WebGPU tests. The [DB09 test](../gallery/test/playwright/e2e/manhattan-taxi-flows.spec.ts) runs the copied program independently and compares hourly SQL counts with a CSV tally for each direction and for both flows together. [DB07](../gallery/test/playwright/e2e/spatial-join-near.spec.ts) switches between centroid and geometry distance for roads and buildings. [DB08](../gallery/test/playwright/e2e/heatmap-vis.spec.ts) varies grid resolution, search radius and smoothing independently. The DB07 and DB08 tests check both code panels. DB08 now explains projected meters and σ in grid cells, closing its finding.

**December 23 baseline.** The original review used `feat/testing-infrastructure` at `ca1ccba4` with local changes. The [gallery tests](../gallery/test) covered the index, 17 Compute lessons, UI19 and UI20 in Playwright, UI program types and two GPU integration cases. The [Compute page test](../gallery/test/playwright/e2e/compute.spec.ts#L85) checks map initialization for COMPUTE01–COMPUTE04. A successful run can therefore miss the COMPUTE01 transition and the COMPUTE03 formula. The broader checks below used temporary scripts against the local production build and Vite. They are review observations, outside the permanent test suite.

| Check | Outcome |
| --- | --- |
| Catalog and live build | 74 distinct cards, 74 pages and one compatibility redirect. Chrome with WebGPU opened all 74 pages and exercised 18 alternate states. The document width stayed within 390 CSS pixels after resizing from 1,200 pixels. This check does not detect every clipped panel. |
| Copied programs | Extracted rendered TypeScript from the expanded source panel in each state. Strict TypeScript accepted 66 of 74 defaults and all 18 alternate programs. Vite and Chrome started 68 defaults and 17 alternates. For minimal programs, the test supplied the page’s host markup without its application script. UI and the full Compute programs supplied their own markup. |
| Interaction checks | Selected and cleared a building, hid and restored another, started the camera tour, changed styles and imagery, changed DB06 and COMPUTE01 inputs, picked buildings in COMPUTE03 and COMPUTE04 and changed destination in PLOT11. Brushes in UI02, UI03, UI05, UI06 and UI08 restored their rectangles and neighborhood codes after reload. |
| Independent checks | The [PLOT11 trip CSV](../gallery/public/data/taxi-gallery-trips.csv) confirms 71 JFK trips at 10 a.m. to Midtown Center and 57 to Midtown East. The [browser test](../gallery/test/playwright/e2e/plot-examples.spec.ts) checks both destinations, the return to Midtown Center and an interval covering both airports. A separate CPU tally of parking reports reproduced COMPUTE13’s 12,067 events, 97 ZIP codes and closest cosine similarity of 0.906117 for 11205 and 11373. The gallery WebGPU tests compare COMPUTE14 with PySAL and check multipart road lengths. |
| Build and lint | Node 26.13.0 and npm 12.2.2. Gallery lint, TypeScript and `npm run build -w gallery` passed. Root `make build` stopped at [a Plot test](../autk-plot/test/vitest/node/unit/builtin-transforms.test.ts#L89) that supplies a plain number as an AutkId. Rebuilt Plot ESM and declarations directly with Vite, then built the umbrella and gallery. The root build failed in that run. |
| Gallery suites | `npm run test:integration -- gallery/` passed 2 tests. `npm run test:webgpu -- gallery/` passed 2 tests. The Playwright gallery project ran on alternate local ports because port 4180 was occupied. The first pass had two readiness timeouts in COMPUTE01 and COMPUTE02. Both passed on a focused retry. A second complete run passed all 20 tests. |
| Limits | Chrome on this workstation only. Some map inputs produced warnings about missing heights, incomplete OSM relations or raster resampling. Startup checks do not establish all gesture paths, exact visual parity, offline availability, accessibility conformance, numerical validity of every study or performance across devices. No gallery implementation or package tests were edited. |
