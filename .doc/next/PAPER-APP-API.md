# Autark API usage by source file

Companion to the [Autark usage and gap analysis](AUTARK-USAGE.md). Regenerate with `node usecases/scripts/study-paper-apps.mjs --markdown` after building the packages.

The second column lists runtime imports after TypeScript removes type-only references. The third lists calls on named Autark classes and interfaces, with repeated call sites counted. A file can call a method on an object received from elsewhere without importing it. The JSON output includes line numbers.

Constructors, free functions, object properties, callbacks and anonymous return types are outside the method counts. The Pulse heatmap adapter is labeled separately. A dash means no direct observation in that column. Source includes reference paths and files outside the live page. Counts measure call sites, independent of how often they run.

[TaxiVis](#taxivis) · [Urbane](#urbane) · [Urban Pulse](#urban-pulse) · [Urban Chronicles](#urban-chronicles) · [Shadows](#shadows) · [Shared helpers](#shared-helpers)

## TaxiVis

| File · TS lines | Runtime imports by package | Method calls by declaring type |
| --- | --- | --- |
| [analysis.ts](../../usecases/src/taxivis/analysis.ts) · 151 | **map** AutkMap, MapEvent<br>**ui** Latest | **EventEmitter** on ×2<br>**AutkMap** destroy ×2, init<br>**Latest** cancel, start |
| [autkplot.ts](../../usecases/src/taxivis/autkplot.ts) · 287 | **core** ColorMapDomainStrategy<br>**plot** AutkPlot, PlotEvent, PlotStyle, hasRegisteredPlot, registerPlot | **EventEmitter** on ×3<br>**AutkPlot** destroy, setBrushExtent ×2<br>**PlotStyle** setHighlightColor |
| [config.ts](../../usecases/src/taxivis/config.ts) · 26 | – | – |
| [data.ts](../../usecases/src/taxivis/data.ts) · 14 | – | – |
| [engine.ts](../../usecases/src/taxivis/engine.ts) · 215 | – | **AutkDb** rawQuery ×2 |
| [link.ts](../../usecases/src/taxivis/link.ts) · 54 | – | – |
| [main.ts](../../usecases/src/taxivis/main.ts) · 445 | **db** AutkDb<br>**ui** bindUrl, choices, custom, bar, button, iconButton, loadingOverlay | **AutkDb** destroy, getLayer, loadCsv, loadGeojson<br>**AutkMap** resize, setSelectionTool<br>**Choices** onChange, update<br>**Codec** format ×3, parse |
| [mapview.ts](../../usecases/src/taxivis/mapview.ts) · 137 | **core** ColorMapDomainStrategy<br>**map** TILE_SOURCES | **AutkMap** draw, fitBounds, loadCollection ×5, loadTiles, removeLayer, setSkipped, setTooltip, updateColorMap ×2, updateRaster, updateRenderInfo ×5, updateThematic |
| [multiples.ts](../../usecases/src/taxivis/multiples.ts) · 181 | **ui** choice, choices, Latest, button, panel, segmented | **AutkMap** screenToLonLat<br>**Choices** onChange, set<br>**Latest** cancel ×2, start |
| [panels.ts](../../usecases/src/taxivis/panels.ts) · 202 | – | – |
| [proj.ts](../../usecases/src/taxivis/proj.ts) · 13 | **core** lonLatToCrs | – |
| [selection.ts](../../usecases/src/taxivis/selection.ts) · 108 | **core** pointInGeometry, pointInRing | **NamedSelection** addFlow ×2, addPlace ×3, hasPlace ×2, removePlace, undo<br>**AutkMap** addNamedSelection, removeNamedSelection, setActiveNamedSelection, undoNamedSelection |
| [sql.ts](../../usecases/src/taxivis/sql.ts) · 234 | **core** ringKey<br>**db** regionPredicate, selectionSql | – |
| [state.ts](../../usecases/src/taxivis/state.ts) · 126 | **core** NamedSelection | **EventEmitter** off, on |
| [timecard.ts](../../usecases/src/taxivis/timecard.ts) · 160 | – | – |
| [urlstate.ts](../../usecases/src/taxivis/urlstate.ts) · 211 | **core** NamedSelection | **NamedSelection** addFlow, addPlace ×2 |
| [wire.ts](../../usecases/src/taxivis/wire.ts) · 129 | **map** MapEvent | **EventEmitter** on ×2<br>**AutkMap** setSelection, setSelectionTool |
| [workspace.ts](../../usecases/src/taxivis/workspace.ts) · 197 | **ui** choices, choice, list, bar, drawer, floatingLayout, segmented, select, tabs, toggles | **Choices** onChange ×4, set ×3 |

## Urbane

This table records the original audit. The links point to the reorganized files. See the [current file guide](../../usecases/src/urbane/README.md#reading-the-code) for the split between scoring, sky sampling and proposal analysis.

| File · TS lines | Runtime imports by package | Method calls by declaring type |
| --- | --- | --- |
| [app.ts](../../usecases/src/urbane/src/app.ts) · 452 | **core** createCoordinateTransform | **AutkDb** getWorkspaceConfiguration |
| [compute-score.ts](../../usecases/src/urbane/src/compute-score.ts) · 142 | **compute** ComputeGpgpu, ComputeRender<br>**core** computeOrigin | **ComputeGpgpu** run<br>**ComputeRender** run |
| [config.ts](../../usecases/src/urbane/src/config.ts) · 9 | – | – |
| [CSV preparation](../../usecases/src/urbane/src/data.ts) · 85 | – | – |
| [db.ts](../../usecases/src/urbane/src/db.ts) · 183 | **db** AutkDb, isVectorFeatureCollection | **AutkDb** getLayer ×3, getLayersMetadata, loadCsv, loadGeojson ×2, loadOsm, rawQuery ×2, removeLayer ×2, spatialQuery ×6, updateTable |
| [compute-impact.ts](../../usecases/src/urbane/src/compute-impact.ts) · 135 | **compute** ComputeRender<br>**core** computeBoundingBox, computeGeometryCentroid, normalizeBuildingFeature | **ComputeRender** run |
| [main.ts](../../usecases/src/urbane/main.ts) · 26 | – | – |
| [map.ts](../../usecases/src/urbane/src/map.ts) · 246 | **core** ColorMapDomainStrategy, computeBoundingBox, valueAtPath<br>**map** AutkMap, MapEvent, RegionDrawer, RegionDrawerEvent, TILE_SOURCES | **EventEmitter** on ×3<br>**AutkMap** draw ×14, fitBounds ×3, getTileStats, init, loadCollection ×5, loadTiles, removeLayer ×6, setSelection ×8, updateColorMap ×4, updateRenderInfo ×22, updateThematic ×4<br>**RegionDrawer** setTool ×2 |
| [plot.ts](../../usecases/src/urbane/src/plot.ts) · 85 | **plot** AutkPlot, PlotEvent | **EventEmitter** on ×2<br>**AutkPlot** destroy ×3, setSelection ×5 |
| [Road geometry](../../usecases/src/urbane/src/data.ts) · 84 | **core** createCoordinateTransform, DEFAULT_WORKSPACE_CRS | – |
| [compute-sky.ts](../../usecases/src/urbane/src/compute-sky.ts) · 77 | **core** computeOrigin, createCoordinateTransform, DEFAULT_WORKSPACE_CRS, normalizeBuildingFeature | – |
| [ui.ts](../../usecases/src/urbane/src/ui.ts) · 577 | **ui** bindUrl, choice, choices, custom, flag, omitDefault | **Choices** onChange, set ×10 |

## Urban Pulse

| File · TS lines | Runtime imports by package | Method calls by declaring type |
| --- | --- | --- |
| [app.ts](../../usecases/src/pulse/app.ts) · 581 | **core** pointInGeometry<br>**ui** linked | – |
| [beat-plot.ts](../../usecases/src/pulse/beat-plot.ts) · 572 | **plot** hasRegisteredPlot, registerPlot | – |
| [config.ts](../../usecases/src/pulse/config.ts) · 88 | – | – |
| [data.ts](../../usecases/src/pulse/data.ts) · 550 | – | – |
| [heatmap.ts](../../usecases/src/pulse/heatmap.ts) · 328 | **db** AutkDb | **HeatmapDbAdapter** buildHeatmap, destroy, getRaster, loadCsv, loadGeojson, rawQuery, removeLayer, setWorkspace ×2 |
| [main.ts](../../usecases/src/pulse/main.ts) · 38 | – | – |
| [map.ts](../../usecases/src/pulse/map.ts) · 279 | **core** ColorMapDomainStrategy<br>**map** AutkMap, MapEvent, TILE_SOURCES | **EventEmitter** on ×4<br>**NamedSelection** addPlace, removePlace<br>**AutkMap** createNamedSelection ×2, destroy, draw ×7, fitBounds ×2, getTileStats ×2, init, loadCollection ×3, loadTiles ×2, setHover, setLayerOrder ×2, setSkipped, updateColorMap, updateRaster ×2, updateRenderInfo ×6 |
| [plot.ts](../../usecases/src/pulse/plot.ts) · 412 | **core** ColorMapDomainStrategy<br>**plot** AutkPlot, PlotEvent | **EventEmitter** on ×6<br>**AutkPlot** destroy ×6, setBrushExtent ×4, setHover ×2, setSelection ×4 |
| [selection.ts](../../usecases/src/pulse/selection.ts) · 154 | – | – |
| [similarity-plot.ts](../../usecases/src/pulse/similarity-plot.ts) · 54 | **plot** hasRegisteredPlot, registerPlot | – |
| [similarity.ts](../../usecases/src/pulse/similarity.ts) · 182 | – | – |
| [ui.ts](../../usecases/src/pulse/ui.ts) · 761 | **ui** bindUrl, choice, choices, custom, flag, integer, numbers, omitDefault | **Choices** onChange, set ×10, update ×8 |

## Urban Chronicles

| File · TS lines | Runtime imports by package | Method calls by declaring type |
| --- | --- | --- |
| [color.ts](../../usecases/src/chronicles/color.ts) · 123 | **core** ColorMap, ColorMapDomainStrategy, ColorMapInterpolator | **ColorMap** getColorArray, getColorFunction |
| [data.ts](../../usecases/src/chronicles/data.ts) · 289 | **db** AutkDb<br>**ui** Opening | **AutkDb** destroy ×2, rawQuery ×2<br>**Opening** open |
| [lineage-timeline.ts](../../usecases/src/chronicles/lineage-timeline.ts) · 126 | **plot** hasRegisteredPlot, registerPlot | – |
| [lot-filter-model.ts](../../usecases/src/chronicles/lot-filter-model.ts) · 221 | – | – |
| [lot-filter-plots.ts](../../usecases/src/chronicles/lot-filter-plots.ts) · 487 | **plot** AutkPlot, PlotEvent<br>**ui** button, iconButton | **EventEmitter** on ×2<br>**AutkPlot** destroy ×2, setBrushExtent ×3, setSelection |
| [main.ts](../../usecases/src/chronicles/main.ts) · 1546 | **core** ColorMapDomainStrategy<br>**plot** AutkPlot<br>**ui** bindUrl, choice, choices, custom, flag, integer, Latest, omitDefault, bar, button, checkbox, drawer, floatingLayout, loadingOverlay, panel, progressBanner, select | **AutkPlot** destroy ×6<br>**Choices** onChange, same ×3, set ×7, update ×7<br>**Latest** cancel ×5, start ×3<br>**Opening** close ×2 |
| [map.ts](../../usecases/src/chronicles/map.ts) · 373 | **core** ColorMap, lonLatToCrs, reprojectBounds<br>**map** AutkMap, MapEvent, TILE_SOURCES | **Camera** getModelViewMatrix, restoreState ×4, saveState ×3, update ×2<br>**ColorMap** rgbToHex ×2<br>**EventEmitter** on ×3<br>**AutkMap** destroy, draw ×4, fitBounds, init, loadCollection ×4, loadTiles, removeLayer ×3, screenToLonLat, setHover, setLayerOrder ×2, setSelection, setTooltip, updateColorMap, updateRenderInfo ×3, updateThematic<br>**MapStyle** getHighlightColor, getHoverColor, getInvalidValueColor, setInvalidValueColor |
| [matrix-plot.ts](../../usecases/src/chronicles/matrix-plot.ts) · 298 | **plot** featureId, hasRegisteredPlot, registerPlot, registerTransform<br>**ui** button | – |
| [matrix.ts](../../usecases/src/chronicles/matrix.ts) · 394 | **plot** AutkPlot, PlotEvent<br>**ui** button | **EventEmitter** on ×2<br>**AutkPlot** destroy ×2, setHover, setSelection |
| [parcel-history-plot.ts](../../usecases/src/chronicles/parcel-history-plot.ts) · 333 | **plot** AutkPlot, featureId, hasRegisteredPlot, registerPlot, registerTransform | – |
| [parcel-history.ts](../../usecases/src/chronicles/parcel-history.ts) · 121 | – | – |

## Shadows

| File · TS lines | Runtime imports by package | Method calls by declaring type |
| --- | --- | --- |
| [main.ts](../../usecases/src/shadows/main.ts) · 22 | – | – |
| [src/app-analysis.ts](../../usecases/src/shadows/src/app-analysis.ts) · 147 | – | – |
| [src/app-results.ts](../../usecases/src/shadows/src/app-results.ts) · 92 | – | – |
| [src/app.ts](../../usecases/src/shadows/src/app.ts) · 523 | – | **AutkDb** getLayer, getLayersMetadata, getWorkspaceConfiguration ×4 |
| [src/compute-attribution.ts](../../usecases/src/shadows/src/compute-attribution.ts) · 163 | **compute** ComputeRaycast | **ComputeRaycast** prepare<br>**PreparedRayScene** dispose, run<br>**RaycastResult** hit |
| [src/compute-forward.ts](../../usecases/src/shadows/src/compute-forward.ts) · 151 | **compute** ComputeRender | **ComputeRender** prepare<br>**PreparedScene** dispose, run |
| [src/compute-inverse.ts](../../usecases/src/shadows/src/compute-inverse.ts) · 194 | **compute** ComputeRaycast, GpuWorkspace | **ComputeRaycast** prepare<br>**GpuWorkspace** orderedRuns, read ×3, release, run, upload ×4, zeros ×3<br>**PreparedRayScene** dispose, scatter |
| [src/compute-raycast.ts](../../usecases/src/shadows/src/compute-raycast.ts) · 109 | **compute** ComputeRaycast | **ComputeRaycast** prepare<br>**PreparedRayScene** dispose, run<br>**RaycastResult** hit |
| [src/compute-scene.ts](../../usecases/src/shadows/src/compute-scene.ts) · 79 | **compute** ComputeRender | **ComputeRender** prepare<br>**PreparedScene** dispose |
| [src/compute-shadow.ts](../../usecases/src/shadows/src/compute-shadow.ts) · 216 | – | **PreparedScene** run ×2 |
| [src/compute-temporal.ts](../../usecases/src/shadows/src/compute-temporal.ts) · 322 | **compute** ComputeGpgpu | **ComputeGpgpu** reduceRuns |
| [src/data.ts](../../usecases/src/shadows/src/data.ts) · 157 | **core** normalizeBuildingFeature | – |
| [src/db.ts](../../usecases/src/shadows/src/db.ts) · 64 | **core** computeBoundingBox<br>**db** AutkDb, isVectorFeatureCollection | **AutkDb** getLayer ×3, getLayersMetadata, loadOsm |
| [src/geometry.ts](../../usecases/src/shadows/src/geometry.ts) · 95 | **core** computeOrigin, reprojectFeatureCollection, TriangulatorBuildings | **TriangulatorBuildings** buildMesh |
| [src/grid.ts](../../usecases/src/shadows/src/grid.ts) · 58 | **core** createCoordinateTransform, DEFAULT_WORKSPACE_CRS | – |
| [src/map.ts](../../usecases/src/shadows/src/map.ts) · 284 | **core** ColorMapDomainStrategy<br>**map** AutkMap, MapEvent, RegionDrawer, RegionDrawerEvent, TILE_SOURCES | **EventEmitter** on ×3<br>**FeatureIndex** idsAt ×3, positionsOf<br>**AutkMap** draw ×13, fitBounds ×2, getFeatureIndex ×4, getTileStats, init, loadCollection ×3, loadTiles, removeLayer ×4, setSelection ×4, updateColorMap ×4, updateRaster ×2, updateRenderInfo ×14, updateThematic ×2<br>**RegionDrawer** setTool ×2 |
| [src/metrics.ts](../../usecases/src/shadows/src/metrics.ts) · 248 | **core** createCoordinateTransform, DEFAULT_WORKSPACE_CRS, pointInRing | – |
| [src/plot.ts](../../usecases/src/shadows/src/plot.ts) · 73 | **core** ColorMapDomainStrategy, ColorMapInterpolator<br>**plot** AutkPlot | **AutkPlot** destroy ×4 |
| [src/scenario.ts](../../usecases/src/shadows/src/scenario.ts) · 279 | **core** createCoordinateTransform, DEFAULT_WORKSPACE_CRS | – |
| [src/solar.ts](../../usecases/src/shadows/src/solar.ts) · 197 | – | – |
| [src/ui.ts](../../usecases/src/shadows/src/ui.ts) · 123 | – | **Choices** onChange, set, update ×2<br>**Codec** format ×3 |
| [src/ui/analysis.ts](../../usecases/src/shadows/src/ui/analysis.ts) · 194 | **ui** Latest | **Choices** set ×2, update<br>**Latest** cancel, start |
| [src/ui/area.ts](../../usecases/src/shadows/src/ui/area.ts) · 118 | – | – |
| [src/ui/controls.ts](../../usecases/src/shadows/src/ui/controls.ts) · 82 | – | – |
| [src/ui/monthly.ts](../../usecases/src/shadows/src/ui/monthly.ts) · 51 | – | – |
| [src/ui/period.ts](../../usecases/src/shadows/src/ui/period.ts) · 97 | **ui** dateInput | **Choices** onChange, set ×5, update ×2 |
| [src/ui/scenario.ts](../../usecases/src/shadows/src/ui/scenario.ts) · 144 | – | – |
| [src/ui/view.ts](../../usecases/src/shadows/src/ui/view.ts) · 101 | **ui** bindUrl, choice, choices, custom, date, flag, integer, omitDefault, ringParam | **Codec** format |
| [src/ui/workspace.ts](../../usecases/src/shadows/src/ui/workspace.ts) · 213 | – | **Choices** onChange, set ×3, update |

## Shared helpers

| File · TS lines | Runtime imports by package | Method calls by declaring type |
| --- | --- | --- |
| [building-massing.ts](../../usecases/src/shared/building-massing.ts) · 226 | **core** computeBoundingBox, normalizeBuildingFeature | – |
| [camera-param.ts](../../usecases/src/shared/camera-param.ts) · 79 | **ui** custom | **Camera** resetCamera, restoreState, saveState |
| [duckdb.ts](../../usecases/src/shared/duckdb.ts) · 6 | – | **AutkDb** init |
| [ui.ts](../../usecases/src/shared/ui.ts) · 63 | – | – |
