# Autark gallery review

December 23, 2026 · Working tree on `feat/testing-infrastructure` at `ca1ccba4`, including local changes

**Keep the focused lessons.** All 74 catalog pages opened in Chrome. I would keep 46 as they are, clarify 10 and fix 18. The highest priorities are incorrect results after interaction, inconsistent analytical claims and programs that readers cannot reproduce. No example needs another module just to increase coverage.

The baseline is the [upcoming release](RELEASE-NEXT.md), the public workspace exports and their tests. The review separates the live page, the short **API in focus** excerpt and the longer **runnable example**. Short excerpts may assume local variables. A runnable program should work with its stated data, host elements and Vite setup. It can omit secondary features while still teaching the main operation.

| Primary module | Keep | Clarify | Fix | Total |
| --- | ---: | ---: | ---: | ---: |
| DB | 6 | 1 | 2 | 9 |
| Compute | 12 | 1 | 4 | 17 |
| Map | 6 | 2 | 7 | 15 |
| Plot | 7 | 1 | 4 | 12 |
| UI | 15 | 5 | 1 | 21 |
| **Total** | **46** | **10** | **18** | **74** |

Each lesson has one decision, determined by its most important finding. **Keep** means its main operation fits the current contract. **Clarify** covers wording, units and teaching improvements. **Fix** covers a wrong result, a broken sample or a concrete mismatch with the advertised operation. The [inventory](#example-inventory) links to every implementation.

## First fixes

### Results a reader could misinterpret

1. **P11 loses the current trips after changing destinations.** In [bubble-annotations.ts](../gallery/src/autk-plot/bubble-annotations.ts#L75), the chart receives a new profile while the hover and click handlers retain the original ID index. Click the JFK point at 10 a.m. for Midtown Center, switch to Midtown East and click again, then return to Midtown Center. The first click showed 71 JFK trips. Both later clicks showed zero and hover lost the median. An independent count in [the CSV](../gallery/public/data/taxi-gallery-trips.csv) gives 71, 57 and 71 trips for those choices. Rebuild the index whenever the collection changes, before event handlers can read it. Test both directions and a brush.
2. **A07 publishes two formulas.** The [panel](../gallery/src/autk-map/compute-render-osm-view-score.html#L46) assigns 25%, 25% and 50% to water, parks and sky. The [calculation](../gallery/src/autk-map/compute-render-osm-view-score.ts#L172) uses 20%, 35% and 45%. The New York Stock Exchange showed 0.0% water, 0.0% parks and 18.3% sky, with a score of 0.082. The printed formula implies about 0.092. Decide which weights express the study, then derive the panel and score from one definition. The copy should show the same weighted sum and obstacles. It currently reports maximum sky exposure for three buildings with three floors, while the live example samples ten floors of one building with neighboring buildings present.
3. **I01 teaches a different height policy and gesture from Map.** The [page](../gallery/src/autk-map/building-picking.ts#L18) uses 3 m per level and assumes a 20 m fallback. [Core](../autk-core/src/building-feature.ts#L95) uses 3.4 m per level with inherited part tags. The live layer skipped 158 missing-height and four invalid-height cases. Use `resolveBuildingParts` and distinguish tagged heights, estimates and skipped parts. A single click did nothing at the tested point, a double-click selected one building and Clear returned to zero. Set `pickOn: 'click'` or teach the default double-click. The header kept saying “Loading map…” after a successful pick. Connect its status element to the shared readiness state.
4. **A03 and the roads view of P07 describe a different distance question.** [DB defaults to centroids](../autk-db/src/use-cases/spatial-join/use-case.ts#L55) and measures distance in workspace units. Both pages use 200 in the default EPSG:3395. At latitude 40.707°, the east-west segment from −74.011° to −74.00920337° measures 200.0 projected meters there and about 151.8 m in EPSG:32618. For a 200 m buffer around a road or footprint, set the local CRS in DB and Map and use `near: { distance: 200, useCentroid: false }`. If the centroid is the lesson, name it. A04 and the A05 road variant should also state what their projected measurements mean.
5. **A05 accumulates maps.** Changing polygons → roads → polygons left three legend entries and repeated attribution in the map stage. [The initializer](../gallery/src/autk-map/compute-function.ts#L38) disposes of DB only. Register map destruction with the same lifecycle as A04, or keep one map and replace its layer. Verify one legend and one attribution after repeated changes.
6. **A08 shows sampled visibility from a building.** The [live calculation](../gallery/src/autk-map/compute-render-osm-visibility.ts#L87) averages visibility over vertical viewpoints and directions. It does not ask for a target. Explain double-click and the sampled fraction. Use A10 for a single sight line. Remove the unused object-key override from the focus excerpt and keep the session IDs. The copy uses road viewpoints instead. An older calculation can also overwrite a later pick or clear because there is no version check after the await. This last risk comes from code inspection. Test it by delaying the first result.

### Reproducibility of the displayed programs

**12 distinct lessons** failed strict TypeScript or browser startup for the default copy. Eight failed type checking and six failed startup, with P11 and P12 in both groups. The 18 alternate copies added one startup failure, P07 roads. Type checking alone missed four default failures. The shared generators are [source.ts](../gallery/source.ts) and [code.ts](../gallery/code.ts).

| IDs | Strict TypeScript | Browser startup | Correction |
| --- | --- | --- | --- |
| I01 | Missing symbol | Starts | Import `getFeatures` from Core. Its first use is inside the pick handler. |
| I02 | Wrong ID type | Starts | Use `Set<AutkId>` in the excerpt and program. |
| I03 | Nullable geometry | Starts | Use the live vector guard before `computeOrigin` and establish the same origin as Map. |
| A06, A07, A08 | No matching render overload | Start | Narrow DB outputs with `isVectorFeatureCollection` before passing viewpoints to Compute. Follow the live pages. |
| P11 | Duplicate identifier | Transform fails | The helper and chart both import `indexFeatures`. Combine the imports. |
| P12 | Missing symbol | Reference error | Retain `ColorMapDomainStrategy`. The import rewrite no longer matches the helper. |
| P07 | Pass | Missing attribute | Both variants fetch a plain neighborhood file without `sjoin.collect.noise`. Include the CSV import and spatial join. The road variant must load and target the roads layer throughout. |
| B02, T01, T03 | Pass | Empty building mesh | All 13 building features failed to yield a mesh. Adding the live `loadConfig: { buildingsZeroHeight: true }` to temporary copies let all three start. Disclose synthetic display heights or omit buildings in a minimal example. |

Other teaching mismatches are worth fixing alongside those programs.

- **S01** selects eight quantile classes in the live page. [The excerpt](../gallery/code.ts#L76) and [the program](../gallery/source.ts#L186) both fall back to a sequential area scale for `category-short`. Show the class calculation and categorical domain.
- **P09** advertises cross-filtering. The live views propagate selection and hover over unchanged collections. Call it linked highlighting. The copied scatterplot subscribes to click while the main exercise uses brushing.
- **A09** creates a separate [RegionDrawer](../autk-map/src/region-drawer.ts#L80) whose initial tool is `none`. No control activates it, so the SQL callback has no drawing path. Use the live named-selection events or wire both region and arrow tools. A minimal lesson can print the query result.
- **U02** uses `linked<number[]>` in the short excerpt. The live and longer programs already use `linked<AutkId[]>`. **U01–U03** include a loading label in the generated markup but remove the shared runner that updates it. Finish the status update in the standalone wrapper.
- **U08** already uses stable neighborhood codes and normalized brush dimensions. Show the actual codec in the short excerpt. Keep historical pixel links readable. A future data-domain lesson can teach how to restore a numerical interval after a scale change.

## Follow-up for UI lessons

The [current catalog](../gallery/catalog.ts) pairs each UI lesson with a working example from another section. Keep its data, task, and page layout. Add one [UI feature](../gallery/src/autk-ui/additions/) and mark only its essential calls for **API in focus**. Put setup and cleanup in the collapsed **Minimal runnable example**. The first link in **Related examples** opens the original page.

For example, compare [D01](http://localhost:5173/src/autk-map/standalone-geojson-vis.html) with [U13](http://localhost:5173/src/autk-map/standalone-geojson-vis.html?ui=U13). Both switch between the same three geometry files. U13 adds a loading overlay with a retry action for a failed request. The inventory below records the original review and links to the earlier standalone component references.

## Example inventory

Examples are grouped by the first module in the [catalog](../gallery/catalog.ts). The extra [timeseries page](../gallery/src/autk-plot/timeseries-click.html) redirects to P07.

### autk-db · 9

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| D03 · Import into database workspaces | [TypeScript](../gallery/src/autk-map/geojson-vis.ts) | [Open](http://localhost:5173/src/autk-map/geojson-vis.html) | Keep | Reuses a database and checks the selected workspace before importing. The short sample illustrates one workspace. |
| D04 · Load CSV and JSON map layers | [TypeScript](../gallery/src/autk-map/csv-wkt-vis.ts) | [Open](http://localhost:5173/src/autk-map/csv-wkt-vis.html) | Keep | CSV coordinates and WKT across CSV and JSON demonstrate the loader contracts. Preserve the categorical layer switch. |
| B03 · Load raster layers | [TypeScript](../gallery/src/autk-map/geotiff-vis.ts) | [Open](http://localhost:5173/src/autk-map/geotiff-vis.html) | Keep | Single-band counts and RGB classes are distinct. Nearest-neighbor sampling protects the class colors. |
| D06 · Load OpenStreetMap from PBF | [TypeScript](../gallery/src/autk-map/osm-layers-pbf.ts) | [Open](http://localhost:5173/src/autk-map/osm-layers-pbf.html) | Keep | The three local PBF modes exercise a box, a named place and a custom tag set. Incomplete OSM relations produced warnings. |
| A01 · Join points to areas | [TypeScript](../gallery/src/autk-map/spatial-join.ts) | [Open](http://localhost:5173/src/autk-map/spatial-join.html) | Keep | A point-in-polygon count and one thematic layer teach the intended join directly. |
| A02 · Chain spatial joins | [TypeScript](../gallery/src/autk-map/spatial-join-multi.ts) | [Open](http://localhost:5173/src/autk-map/spatial-join-multi.html) | Keep | Both aggregates survive on one collection. Switching the displayed property avoids another join. |
| A03 · Find nearby features | [TypeScript](../gallery/src/autk-map/spatial-join-near.ts) | [Open](http://localhost:5173/src/autk-map/spatial-join-near.html) | Fix | Specify centroid versus nearest geometry and choose a projection suitable for the promised 200 m radius. |
| A04 · Build a density heatmap | [TypeScript](../gallery/src/autk-map/heatmap-vis.ts) | [Open](http://localhost:5173/src/autk-map/heatmap-vis.html) | Clarify | Each cell shows a smoothed count of nearby reports. Label the radius in workspace units and sigma in cells. Both grid sizes ran. |
| A09 · Explore Manhattan taxi flows | [TypeScript](../gallery/src/autk-map/manhattan-taxi-flows.ts) | [Open](http://localhost:5173/src/autk-map/manhattan-taxi-flows.html) | Fix | The live SQL and linked shares work through named selections. The copied drawer stays inactive. |

### autk-compute · 17

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| A05 · Compute attributes on the GPU | [TypeScript](../gallery/src/autk-map/compute-function.ts) | [Open](http://localhost:5173/src/autk-map/compute-function.html) | Fix | Dispose of the previous map before changing inputs. Label road lengths in projected units or use a local metric CRS. |
| A06 · Measure sky exposure | [TypeScript](../gallery/src/autk-map/compute-render-osm-sky-exposure.ts) | [Open](http://localhost:5173/src/autk-map/compute-render-osm-sky-exposure.html) | Fix | Narrow the copied viewpoints. Only roads receive sky values. Describe a sampled sky fraction with buildings as occluders. |
| A07 · Calculate a view score | [TypeScript](../gallery/src/autk-map/compute-render-osm-view-score.ts) | [Open](http://localhost:5173/src/autk-map/compute-render-osm-view-score.html) | Fix | Align weights, scene, window sampling and the actual score. The copy also fails the vector input contract. |
| A08 · Analyze visibility | [TypeScript](../gallery/src/autk-map/compute-render-osm-visibility.ts) | [Open](http://localhost:5173/src/autk-map/compute-render-osm-visibility.html) | Fix | Explain building-based sampling and protect against out-of-order results. Align both code panels with session IDs. |
| A10 · Trace a Lower Manhattan sight line | [TypeScript](../gallery/src/autk-compute/raycast.ts) | [Open](http://localhost:5173/src/autk-compute/raycast.html) | Keep | The prepared scene uses a local projected frame. Any, closest and distinct hits have different, appropriate outputs. |
| A11 · Find shade along Manhattan streets | [TypeScript](../gallery/src/autk-compute/sunlight.ts) | [Open](http://localhost:5173/src/autk-compute/sunlight.html) | Keep | Cached seasonal masks and ordered reductions distinguish total shade from the longest run. Keep the solar approximation explicit. |
| A12 · Measure a building’s share of the view | [TypeScript](../gallery/src/autk-compute/skyline.ts) | [Open](http://localhost:5173/src/autk-compute/skyline.html) | Keep | Separates pixel coverage from the number of views. The denominator is eight overlapping views. |
| A13 · Compare crashes across boroughs | [TypeScript](../gallery/src/autk-compute/collisions.ts) | [Open](http://localhost:5173/src/autk-compute/collisions.html) | Keep | Group and collection reductions cover 1,000 records. Retain the distinction between injury counts and risk. |
| A14 · Discover Manhattan taxi trip patterns | [TypeScript](../gallery/src/autk-compute/clusters.ts) | [Open](http://localhost:5173/src/autk-compute/clusters.html) | Keep | Seeded clustering, standardized inputs and grouped reductions illustrate public extension APIs. |
| A15 · Estimate fares on unseen taxi trips | [TypeScript](../gallery/src/autk-compute/fares.ts) | [Open](http://localhost:5173/src/autk-compute/fares.html) | Keep | Model serialization and held-out error use a training-only median baseline. The split depends on file order. |
| A16 · Compare airport travel windows | [TypeScript](../gallery/src/autk-compute/airport-windows.ts) | [Open](http://localhost:5173/src/autk-compute/airport-windows.html) | Keep | Feature sets preserve overlapping trip membership by ID, including windows across midnight. |
| A17 · Identify the buildings casting shade | [TypeScript](../gallery/src/autk-compute/casters.ts) | [Open](http://localhost:5173/src/autk-compute/casters.html) | Keep | The prepared ray scene resolves GPU counters through featureValues. The overflow check guards rankings. |
| A18 · Find similar parking complaint patterns | [TypeScript](../gallery/src/autk-compute/parking.ts) | [Open](http://localhost:5173/src/autk-compute/parking.html) | Keep | Cosine similarity is computed on hourly profiles. An independent CPU calculation reproduced the closest score. |
| A19 · Do nearby taxi pickups have similar fares? | [TypeScript](../gallery/src/autk-compute/moran.ts) | [Open](http://localhost:5173/src/autk-compute/moran.html) | Keep | The graph uses cell keys to find session IDs. A fixed seed and reference tests support reproducibility. |
| A20 · Map the density of Manhattan taxi pickups | [TypeScript](../gallery/src/autk-compute/density.ts) | [Open](http://localhost:5173/src/autk-compute/density.html) | Keep | A projected 100 m grid, explicit density units and mass in view make the bandwidth comparison interpretable. |
| A21 · Which clinic is closest by travel time? | [TypeScript](../gallery/src/autk-compute/access.ts) | [Open](http://localhost:5173/src/autk-compute/access.html) | Keep | The synthetic graph separates node labels from session IDs. Route reconstruction follows predecessor IDs. |
| A22 · Can we predict a long taxi ride? | [TypeScript](../gallery/src/autk-compute/long-trips.ts) | [Open](http://localhost:5173/src/autk-compute/long-trips.html) | Clarify | The model and scoring steps work. Preserve the original feature ID and properties when adding actual and probability to predicted rides. |

### autk-map · 15

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| D01 · Load map layers from a file | [TypeScript](../gallery/src/autk-map/standalone-geojson-vis.ts) | [Open](http://localhost:5173/src/autk-map/standalone-geojson-vis.html) | Keep | Geometry-specific styling is enough. All three files loaded directly into Map. |
| D02 · Load layers in mixed CRSs | [TypeScript](../gallery/src/autk-map/standalone-geographic-geojson-vis.ts) | [Open](http://localhost:5173/src/autk-map/standalone-geographic-geojson-vis.html) | Clarify | Both workspace choices are projected. Name the 4326 input and 3395 or 3857 output, and use “meters” in the readout. |
| D07 · Render a mixed collection | [TypeScript](../gallery/src/autk-map/mixed-collection.ts) | [Open](http://localhost:5173/src/autk-map/mixed-collection.html) | Keep | A single collection supplies different geometry roles. Hover resolves the original row by ID. Skip warnings are expected. |
| I01 · Select features | [TypeScript](../gallery/src/autk-map/building-picking.ts) | [Open](http://localhost:5173/src/autk-map/building-picking.html) | Fix | Correct selection instructions, readiness and height policy. Import getFeatures in the copied program. |
| I02 · Hide and restore features | [TypeScript](../gallery/src/autk-map/building-hiding.ts) | [Open](http://localhost:5173/src/autk-map/building-hiding.html) | Fix | Hide and restore worked. Both code panels lose the AutkId type. Clear the hidden set as well as the map on restore. |
| I03 · Navigate and animate the camera | [TypeScript](../gallery/src/autk-map/camera-animation-vis.ts) | [Open](http://localhost:5173/src/autk-map/camera-animation-vis.html) | Fix | The tour started. Narrow the road collection and load it first so the copied camera path and map use the same origin. |
| S01 · Color by category and value | [TypeScript](../gallery/src/autk-map/colormap-values.ts) | [Open](http://localhost:5173/src/autk-map/colormap-values.html) | Fix | The size-class variant uses eight categories. Both code panels show continuous area instead. |
| S03 · Apply map style presets | [TypeScript](../gallery/src/autk-map/map-styles.ts) | [Open](http://localhost:5173/src/autk-map/map-styles.html) | Keep | All five presets could be selected. A style comparison can use display-only fallback heights. |
| S04 · Adjust layer render properties | [TypeScript](../gallery/src/autk-map/layer-opacity.ts) | [Open](http://localhost:5173/src/autk-map/layer-opacity.html) | Keep | The two opacity sliders and border toggle use the appropriate render updates. Keep this lesson focused. |
| B01 · Imagery | [TypeScript](../gallery/src/autk-map/tiles-basemap.ts) · [tiles-example.ts](../gallery/src/autk-map/tiles-example.ts) | [Open](http://localhost:5173/src/autk-map/tiles-basemap.html) | Keep | Imagery alone is sufficient. The default and dark variants reached the interactive state. The visibility toggle hid imagery. |
| B02 · Imagery + vectors | [TypeScript](../gallery/src/autk-map/osm-layers-pbf-imagery.ts) · [osm-layers-pbf-basemap.ts](../gallery/src/autk-map/osm-layers-pbf-basemap.ts) · [osm-layers-pbf-example.ts](../gallery/src/autk-map/osm-layers-pbf-example.ts) | [Open](http://localhost:5173/src/autk-map/osm-layers-pbf-imagery.html) | Fix | Restore the live building configuration in the copied vector loop. The Niterói buildings otherwise produce an empty mesh. |
| T02 · Imagery + terrain | [TypeScript](../gallery/src/autk-map/terrain-tiles.ts) · [terrain-example.ts](../gallery/src/autk-map/terrain-example.ts) · [tiles-example.ts](../gallery/src/autk-map/tiles-example.ts) | [Open](http://localhost:5173/src/autk-map/terrain-tiles.html) | Keep | Imagery plus elevation works without vector data. The default and dark variants reached the interactive state. |
| T03 · Imagery + vectors + terrain | [TypeScript](../gallery/src/autk-map/osm-layers-pbf-imagery-terrain.ts) · [osm-layers-pbf-basemap.ts](../gallery/src/autk-map/osm-layers-pbf-basemap.ts) · [osm-layers-pbf-example.ts](../gallery/src/autk-map/osm-layers-pbf-example.ts) | [Open](http://localhost:5173/src/autk-map/osm-layers-pbf-imagery-terrain.html) | Fix | Same building failure as B02. Keep the transparent surface choice that exposes imagery below the vectors. |
| T01 · Vectors + terrain (stream) | [TypeScript](../gallery/src/autk-map/osm-layers-pbf-terrain.ts) · [osm-layers-pbf-basemap.ts](../gallery/src/autk-map/osm-layers-pbf-basemap.ts) · [osm-layers-pbf-example.ts](../gallery/src/autk-map/osm-layers-pbf-example.ts) | [Open](http://localhost:5173/src/autk-map/osm-layers-pbf-terrain.html) | Fix | Same building failure as B02. Keep the terrain-only comparison independent of imagery. |
| T04 · Vectors + terrain (local) | [TypeScript](../gallery/src/autk-map/terrain-layers-niteroi.ts) | [Open](http://localhost:5173/src/autk-map/terrain-layers-niteroi.html) | Clarify | The copy loads elevation alone. Include one draped vector layer. Explain that the local grid was reduced from 2,134 × 1,503 to 1,191 × 839. |

### autk-plot · 12

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| P01 · Compare categories with bars | [TypeScript](../gallery/src/autk-plot/barchart-click.ts) | [Open](http://localhost:5173/src/autk-plot/barchart-click.html) | Keep | A shared collection and pointer-only hover forwarding demonstrate a minimal two-way link. |
| P02 · Explore with a scatterplot | [TypeScript](../gallery/src/autk-plot/scatterplot-brush.ts) | [Open](http://localhost:5173/src/autk-plot/scatterplot-brush.html) | Keep | A two-axis brush forwards IDs unchanged. Persistence would be a separate lesson. |
| P03 · Explore with a histogram | [TypeScript](../gallery/src/autk-plot/histogram-brush.ts) | [Open](http://localhost:5173/src/autk-plot/histogram-brush.html) | Keep | One-dimensional binning links each bin back to source neighborhoods. |
| P04 · Compare with a heat matrix | [TypeScript](../gallery/src/autk-plot/heatmatrix-click.ts) | [Open](http://localhost:5173/src/autk-plot/heatmatrix-click.html) | Keep | Two-dimensional binning and cell selection use the same source collection as the map. |
| P05 · Inspect records in a table | [TypeScript](../gallery/src/autk-plot/table-click.ts) | [Open](http://localhost:5173/src/autk-plot/table-click.html) | Keep | Sorting and formatting rows retain feature-based linking. This is a useful identity example. |
| P06 · Compare with parallel axes | [TypeScript](../gallery/src/autk-plot/parallel-coordinates.ts) | [Open](http://localhost:5173/src/autk-plot/parallel-coordinates.html) | Keep | Vertical brushing and hover are appropriate for parallel axes. Identify the district code as categorical. |
| P07 · Explore noise reports over time | [TypeScript](../gallery/src/autk-plot/temporal-events-click.ts) | [Open](http://localhost:5173/src/autk-plot/temporal-events-click.html) | Fix | Both copied variants lack the collected events. Use the correct target throughout and specify the road distance rule. |
| P08 · Compare with a box plot | [TypeScript](../gallery/src/autk-plot/boxplot-district.ts) | [Open](http://localhost:5173/src/autk-plot/boxplot-district.html) | Keep | The box-statistics transform groups neighborhoods by district while keeping selections linked. |
| P09 · Link two charts to the map | [TypeScript](../gallery/src/autk-plot/two-linked-plots.ts) | [Open](http://localhost:5173/src/autk-plot/two-linked-plots.html) | Fix | Match the copied scatter event to BRUSH. The live views highlight a subset without filtering the underlying datasets. |
| P10 · Manhattan’s noise rhythms | [TypeScript](../gallery/src/autk-plot/scatterplot-series.ts) | [Open](http://localhost:5173/src/autk-plot/scatterplot-series.html) | Clarify | The two plots exchange IDs and shares correctly. Change the source comment about “indexes” to describe IDs. |
| P11 · Two airports, one destination | [TypeScript](../gallery/src/autk-plot/bubble-annotations.ts) | [Open](http://localhost:5173/src/autk-plot/bubble-annotations.html) | Fix | Rebuild the profile index after each destination change. Remove the duplicate import from the displayed program. |
| P12 · Same route, different ride | [TypeScript](../gallery/src/autk-plot/grouped-bars.ts) | [Open](http://localhost:5173/src/autk-plot/grouped-bars.html) | Fix | The live cohorts share domains and reuse trip features. Restore the missing color-domain import in the copy. |

### autk-ui · 21

| Example | Code | Live example | Decision | Assessment |
| --- | --- | --- | --- | --- |
| U01 · Save map settings in the URL | [TypeScript](../gallery/src/autk-ui/url-state-map.ts) | [Open](http://localhost:5173/src/autk-ui/url-state-map.html) | Clarify | The hash model distinguishes settings pushed to history from camera updates. Clear the standalone loading label. |
| U02 · Link a map and plot without echoes | [TypeScript](../gallery/src/autk-ui/linked-map-plot.ts) | [Open](http://localhost:5173/src/autk-ui/linked-map-plot.html) | Fix | The live channels use AutkId arrays. Correct the number array in the focus excerpt. Brush reload worked. |
| U03 · Run queries only when a brush ends | [TypeScript](../gallery/src/autk-ui/brush-end-latest.ts) | [Open](http://localhost:5173/src/autk-ui/brush-end-latest.html) | Clarify | Brush-end gating and Latest fit the simulated request. The brush reappeared on reload. Label the total area unit and clear the standalone loading label. |
| U04 · Add a slide-in drawer over a map | [TypeScript](../gallery/src/autk-ui/map-drawer-chrome.ts) | [Open](http://localhost:5173/src/autk-ui/map-drawer-chrome.html) | Clarify | The drawer resolves IDs correctly. Give area and perimeter units and describe the latter as a sum of perimeters. |
| U05 · Organize linked charts with tabs | [TypeScript](../gallery/src/autk-ui/split-workspace-tabs.ts) | [Open](http://localhost:5173/src/autk-ui/split-workspace-tabs.html) | Keep | Tabs and gridLayout are the lesson. The scatter brush reappeared on reload. A full workspace is unnecessary. |
| U06 · Arrange a map and stacked panels | [TypeScript](../gallery/src/autk-ui/grid-workspace.ts) | [Open](http://localhost:5173/src/autk-ui/grid-workspace.html) | Keep | Linked panels use stable saved keys. The scatter brush reappeared on reload. |
| U07 · Add popovers and modals over a map | [TypeScript](../gallery/src/autk-ui/modal-popover.ts) | [Open](http://localhost:5173/src/autk-ui/modal-popover.html) | Keep | Floating controls illustrate a popover and modal with a shared map. Keep the simpler composition. |
| U08 · Restore camera, brush, and layers | [TypeScript](../gallery/src/autk-ui/reproducible-view.ts) | [Open](http://localhost:5173/src/autk-ui/reproducible-view.html) | Clarify | The saved codes and normalized rectangle survived reload. Show the real neighborhoodSelection codec in the excerpt. |
| U09 · Edit a layer with native fields | [TypeScript](../gallery/src/autk-ui/layer-fields.ts) | [Open](http://localhost:5173/src/autk-ui/layer-fields.html) | Keep | The fields share one model and correctly express the dependency between visibility and labels. |
| U10 · Share filters across controls | [TypeScript](../gallery/src/autk-ui/filter-controls.ts) | [Open](http://localhost:5173/src/autk-ui/filter-controls.html) | Keep | Multiple controls bind to the same mode and layer fields. A local model isolates synchronization. |
| U11 · Build an inspector from small summaries | [TypeScript](../gallery/src/autk-ui/result-summary.ts) | [Open](http://localhost:5173/src/autk-ui/result-summary.html) | Keep | District selection changes a summary and the disclosure exposes a comparison table. |
| U12 · Navigate a workspace with the keyboard | [TypeScript](../gallery/src/autk-ui/workspace-actions.ts) | [Open](http://localhost:5173/src/autk-ui/workspace-actions.html) | Keep | Shared commands drive menu and dropdown navigation. Preserve the explicit keyboard exercise. |
| U13 · Explain loading, errors and empty results | [TypeScript](../gallery/src/autk-ui/request-feedback.ts) | [Open](http://localhost:5173/src/autk-ui/request-feedback.html) | Clarify | The error branch also displays the empty state. Keep the retry action but distinguish a failed request from a successful empty query. |
| U14 · Keep existing controls mounted | [TypeScript](../gallery/src/autk-ui/existing-controls.ts) | [Open](http://localhost:5173/src/autk-ui/existing-controls.html) | Keep | Existing elements stay mounted through field, range, segmented and tab bindings. |
| U15 · Attach behavior to existing overlays | [TypeScript](../gallery/src/autk-ui/existing-overlays.ts) | [Open](http://localhost:5173/src/autk-ui/existing-overlays.html) | Keep | Public drawer, modal and popover bindings teach integration with existing markup. |
| U16 · Compose a custom picker | [TypeScript](../gallery/src/autk-ui/custom-interaction.ts) | [Open](http://localhost:5173/src/autk-ui/custom-interaction.html) | Keep | Positioning, focus trapping and dismissal demonstrate composition below the standard picker level. |
| U17 · Reflow a responsive inspector | [TypeScript](../gallery/src/autk-ui/responsive-inspector.ts) | [Open](http://localhost:5173/src/autk-ui/responsive-inspector.html) | Keep | The responsive grid illustrates snapping, resizing and collapse without requiring a map. |
| U18 · Adapt controls to available space | [TypeScript](../gallery/src/autk-ui/adaptive-controls.ts) | [Open](http://localhost:5173/src/autk-ui/adaptive-controls.html) | Keep | Compact selections, overflow and stored sizes address different container widths. |
| U19 · Move panels between regions | [TypeScript](../gallery/src/autk-ui/move-panels.ts) | [Open](http://localhost:5173/src/autk-ui/move-panels.html) | Keep | Moving and restoring the same panel preserves the note. The browser test also checks mobile layout. |
| U20 · Compose a map workspace | [TypeScript](../gallery/src/autk-ui/map-controls.ts) | [Open](http://localhost:5173/src/autk-ui/map-controls.html) | Keep | The public map control models feed workspace panels. The browser test covers the legend, tool activation and mobile mode. |
| U21 · Edit and compare a building proposal | [TypeScript](../gallery/src/autk-ui/inspector-compositions.ts) | [Open](http://localhost:5173/src/autk-ui/inspector-compositions.html) | Keep | Local draft validation, comparison and navigation are sufficient for this inspector lesson. |

## Coverage of recent capabilities

The strongest migration examples are A16 for overlapping feature sets, A17 for resolving GPU counters back to features, A19 and A21 for ID-based graphs, U08 for historical links, and U17–U21 for responsive workspaces and inspectors. P05 and D07 show why identities matter even in a small example. Preserve the standalone Map lessons, the UI-only controls and the Compute exercises without Map.

The following are candidates for **new, separate lessons**, ordered by how directly they address migration questions. An omission here has no effect on an existing example’s rating.

| Priority | Smallest useful exercise | Current reference |
| --- | --- | --- |
| 1 | Identify three features, reorder two of them and resolve the same selection in both views. Show how a saved domain key differs from a session ID. | [Core identity](../autk-core/src/feature-identity.ts) and [U08 codec](../gallery/src/autk-ui/brush-state.ts) |
| 2 | Restore a numeric brush after a domain change using data bounds. Contrast that result with a normalized rectangle on the original fixed domain. | [Plot brush contract](../autk-plot/README.md#restoring-a-brush) and [Chronicles](../usecases/src/chronicles/lot-filter-plots.ts#L63) |
| 3 | Apply one parsed filter in memory and to a DB export. In a separate exercise, preview a property edit and persist it by ID. | [Core filters and edits](../autk-core/README.md#filtering-records) and [DB edits](../autk-db/README.md#property-edits) |
| 4 | Change the stacking order of two 2D layers without reloading. Keep a completed boundary visible while drawing its replacement in a separate drawing example. | [Map order](../autk-map/README.md#layer-order-and-elevation) and [Pulse](../usecases/src/pulse/map.ts#L162) |
| 5 | Register one transform and verify its contributing IDs. Then offer a separate custom plot example. | [Plot extension API](../autk-plot/README.md#extending-autk-plot) and [Chronicles](../usecases/src/chronicles/parcel-history-plot.ts#L111) |

There is no Core section in the [catalog](../gallery/catalog.ts). A Core-only identity lesson would justify one. U20 uses the public `@urban-toolkit/autk/map-ui` entry point. Include that installation detail when describing how to run the example independently.

## Gallery-wide maintenance

- **Use a single source for the live operation and its displayed code.** The manual [focus excerpts](../gallery/code.ts) and [programs](../gallery/source.ts) can drift independently. The generated Compute lessons demonstrate one way to share code. Keep the excerpts short, give the longer program its actual imports and host requirements, and avoid rewriting imports with exact string matches.
- **Test what readers copy.** Extend the [UI source test](../gallery/test/vitest/node/integration/ui-examples.test.ts) to every default and variant. Type-check the final strings using published declaration entry points. Run them with the documented HTML and data, assert one visible output and exercise the main operation. Checking only imports misses callback errors, incorrect metrics and stale indexes.
- **Test transitions.** Add a second destination for P11, repeated variant changes for A05, a known weighted input for A07, pick and clear for I01, a long road with a nearby endpoint for A03 and P07, and a late completion after clear for A08. Keep the independent references separate from the implementation.
- **Make startup requirements visible.** The [index](../gallery/index.ts#L32) requested 74 preview images and none decoded in the local production build. Provide previews or avoid requesting absent assets. The five tile-service notices are useful. DuckDB also fetched extensions from `extensions.duckdb.org` during this review. Explain that local PBF data eliminates Overpass requests while first-run initialization can still need network access.
- **Label inherited measurements.** P01–P06, P08–P09 and several UI panels reuse `shape_area` or `shape_leng`. Confirm the source units and add a shared data note. Projecting coordinates does not convert source attributes. The display-height fallback used for context in several maps should never be interpreted as a measured building height.
- **Help readers find individual lessons.** Include IDs in search and add a few public API names to the searchable topics outside Compute. Keep filtering by the primary module. Stable IDs make a review, bug report or lesson plan easier to follow.

## Verification and limits

The [gallery tests](../gallery/test) cover the index, 17 Compute lessons, U19 and U20 in Playwright, UI program types and two GPU integration cases. The [Compute page test](../gallery/test/playwright/e2e/compute.spec.ts#L85) checks map initialization for A05–A08. A successful run can therefore miss the A05 transition and the A07 formula. The broader checks below used temporary scripts against the local production build and Vite. They are review observations, outside the permanent test suite.

| Check | Outcome |
| --- | --- |
| Catalog and live build | 74 distinct cards, 74 pages and one compatibility redirect. Chrome with WebGPU opened all 74 pages and exercised 18 alternate states. The document width stayed within 390 CSS pixels after resizing from 1,200 pixels. This check does not detect every clipped panel. |
| Copied programs | Extracted rendered TypeScript from the expanded source panel in each state. Strict TypeScript accepted 66 of 74 defaults and all 18 alternate programs. Vite and Chrome started 68 defaults and 17 alternates. For minimal programs, the test supplied the page’s host markup without its application script. UI and the full Compute programs supplied their own markup. |
| Interaction checks | Selected and cleared a building, hid and restored another, started the camera tour, changed styles and imagery, changed A02 and A05 inputs, picked buildings in A07 and A08 and changed destination in P11. Brushes in U02, U03, U05, U06 and U08 restored their rectangles and neighborhood codes after reload. |
| Independent checks | The P11 CSV counts above verify the stale selection. A separate CPU tally of parking reports reproduced A18’s 12,067 events, 97 ZIP codes and closest cosine similarity of 0.906117 for 11205 and 11373. The gallery WebGPU tests compare A19 with PySAL and check multipart road lengths. |
| Build and lint | Node 26.13.0 and npm 12.2.2. Gallery lint, TypeScript and `npm run build -w gallery` passed. Root `make build` stopped at [a Plot test](../autk-plot/test/vitest/node/unit/builtin-transforms.test.ts#L89) that supplies a plain number as an AutkId. Rebuilt Plot ESM and declarations directly with Vite, then built the umbrella and gallery. The root failure remains. |
| Gallery suites | `npm run test:integration -- gallery/` passed 2 tests. `npm run test:webgpu -- gallery/` passed 2 tests. The Playwright gallery project ran on alternate local ports because port 4180 was occupied. The first pass had two readiness timeouts in A05 and A06. Both passed on a focused retry. A second complete run passed all 20 tests. |
| Limits | Chrome on this workstation only. Some map inputs produced warnings about missing heights, incomplete OSM relations or raster resampling. Startup checks do not establish all gesture paths, exact visual parity, offline availability, accessibility conformance, numerical validity of every study or performance across devices. No gallery implementation or package tests were edited. |
