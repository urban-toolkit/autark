# Autark project memory

This file records decisions that are easy to lose between tasks and branches.
Use the links to check the implementation in the revision you are working on.

- [Architecture](#architecture)
- [Feature identity](#feature-identity)
- [Analytical correctness](#analytical-correctness)
- [Gallery](#gallery)
- [Testing](#testing)
- [Collaboration](#collaboration)

## Architecture

### Start with an external consumer

A researcher should be able to reproduce an analysis using installed packages.
A workspace example can accidentally depend on a private import, an unpublished
type or a helper that exists only in the repository. Try the public call from a
consumer first. A missing operation belongs in the module that owns the data
or execution. Check the [public consumer test](test/vitest/node/integration/feature-identity-types.test.ts).

### Share contracts while keeping execution independent

Core is the common home for identity, geometry and coordinate conventions.
DB owns SQL storage, Compute owns GPU packing, and Map owns picking.
Putting their translations in the umbrella package would leave standalone
users with the same problem. The umbrella re-exports standalone packages.
See [module responsibilities](AGENTS.md#package-responsibilities-and-design-principles).

### Give each piece of state one owner

A built-in Map control and an external UI control can change the same value.
Use Map's public operations and events to keep both views synchronized.
Duplicating the value in a second store makes one control stale after the
other changes. Applications own choices that span independent modules.
See [controls and map state](.doc/RELEASE-NEXT.md#add-controls-without-duplicating-map-state).

### Let camera listeners replace a flight

A [camera event](autk-map/src/map.ts) listener can synchronously set a view,
start a flight, or destroy the map. Copy the destination and register the
flight before dispatch. Check ownership before scheduling or applying another
frame so the earlier flight cannot overwrite the listener's choice.
See the [flight tests](autk-map/test/vitest/node/unit/map-view.test.ts).

### Separate tile addresses from image coordinates

Map selects tiles on the Web Mercator grid. WMS and ArcGIS ImageServer can
return another projection. Use the same source bounds for the request and
texture coordinates, including when a cached parent covers the tile. Changing
the URL alone can shift imagery even when the corners line up. See the
[service options](autk-map/README.md#wms-servers-and-arcgis-image-services)
and [high-latitude pixel check](autk-map/test/vitest/browser/rendering/tiles.webgpu.ts).
Use `getTileStats(id).zoom` to explain the size of a picked block. The same
camera view can render different tile levels at different display densities
while `pickZoom` stays fixed. See [MAP17 at 1× and 2×](gallery/test/playwright/e2e/select-tiles.spec.ts).

### Narrow map events before linking views

[Click and hover](autk-map/src/types-events.ts) distinguish feature IDs from XYZ addresses.
A tile at the northwest corner can coincide numerically with feature zero. Forward
only feature events to Plot. Keep [tile snapshots](autk-map/src/tile-set.ts) compact
when sharing a selection across layers, and persist blocks with their zoom. See the
[consumer type test](test/vitest/node/integration/feature-identity-types.test.ts).

### Reserve numeric tile memory before requesting data

[Map](autk-map/src/layer-tiles.ts) knows the output band count and tile size
before selection. Reserve visible textures first, then use spare slots for
ancestors. A count limit alone cannot bound a multi-band cache. Keep point
queries on the [source](autk-map/src/cog-tile-source.ts) at full resolution.
A visible subset cannot define a stable global [color domain](autk-map/README.md#numeric-raster-tiles).
[MAP16](gallery/src/autk-map/map16.ts) keeps a fixed display range across
bands and reports the original digital numbers, including values above the
color limit. To reveal vectors through a raster, explicitly order the tiles
above them before [testing opacity](gallery/test/playwright/e2e/numeric-tiles.spec.ts).
[MAP18](gallery/src/autk-map/map18.ts) combines original pixel sums and valid
counts on the fixed selection grid. Averaging tile means would give partial
edge tiles too much weight. Regenerate the [summaries](gallery/scripts/prepare-sentinel-tiles.py)
after changing the crop or selection zoom. See the [edge tile check](gallery/test/playwright/e2e/select-tiles.spec.ts).

### Premultiply image colors before filtering

Tile and raster textures share a [fragment shader](autk-map/src/shaders/raster.frag.wgsl).
Keep layer colors unchanged on the CPU and premultiply RGB by alpha on upload.
Multiplying after filtering darkens the edges of transparent tiles and NoData
cells. The shader applies layer opacity once. See the [tile](autk-map/test/vitest/browser/rendering/tiles.webgpu.ts)
and [raster](autk-map/test/vitest/browser/rendering/raster-rgb.webgpu.ts) pixel checks.

### Keep raster colors consistent with the legend

[Map](autk-map/src/layer-raster.ts) defers scalar coloring until the first RGBA
read. Capture the band and category names on load so callers can reuse their
buffers. Repeated values can share colors, but their frequencies matter for
[percentiles](autk-map/test/vitest/node/unit/raster-layer-colors.test.ts).

### Release a DuckDB worker where startup can stall

A terminated DuckDB worker can leave its last request pending. Race cancellation
inside the [browser](autk-db/src/duckdb-browser.ts) and [Node](autk-db/src/duckdb-node.ts)
loaders so they can release the worker and any bootstrap URL on failure or abort.
Ownership passes to the database only after instantiation. Otherwise cleanup can
run twice or never reach the URL revocation. See the [browser restart test](autk-db/test/vitest/browser/integration/db-startup.browser.ts).

### Distinguish OSM progress from public layers

A hidden surface still takes work to build. Report it once during extraction
even when it is absent from the requested layers and their timings. Use the
same layer list and callback throughout acquisition and extraction so edits
during a download cannot redirect progress. See the [OSM example](autk-db/README.md#openstreetmap-areas-bounding-boxes-and-surface)
and [progress tests](autk-db/test/vitest/node/integration/load-osm-bbox.test.ts).

### Draw everything on a map in its own canvas

A picture of the canvas should hold what a person sees on the map. SVG over it
is missing from that picture, cannot lie on terrain or pass behind a building,
and leaves its place when a page scales the map. Regions, flow arrows, kept
boundaries and the shape in progress are drawn with WebGPU. Elements over the
canvas are controls, or empty ones that take the pointer.
See [drawn shapes](autk-map/src/drawn-shapes.ts) and the
[canvas test](autk-map/test/vitest/browser/rendering/region-drawer.webgpu.ts).

### Keep lens rendering and picking together

A [lens](autk-map/src/map-lens.ts) lives in workspace coordinates. Resolve its
[GPU mask](autk-map/src/lens-geometry.ts) relative to the current origin so a
lens can precede the data. Use the same horizontal cut for building depth and
picking. A screen-space test at street level misses a roof in an oblique view.
[Whole buildings](autk-map/src/lens-buildings.ts) instead share one decision
across parts by session ID. See the [pixel and picking tests](autk-map/test/vitest/browser/rendering/lens.webgpu.ts)
and [MAP21](gallery/src/autk-map/map21.ts). Keep shapes together in
[MAP19](gallery/src/autk-map/map19.ts) and the two satellite bands together in
[MAP20](gallery/src/autk-map/map20.ts). Put vectors below both rasters and
[check the map at zero opacity](gallery/test/playwright/e2e/lens.spec.ts)
so readers can locate the comparison. Regenerate the [Lisbon context](gallery/scripts/prepare-lisbon-context.sh)
from the DB03 extract when it changes.

### Keep responsive layouts continuous

Changing a selection or dragging a slider should keep nearby targets still.
[Reserve label widths](autk-ui/src/layout/label-width.ts) in the control's font
so a new value does not resize a toolbar. Check [wrapped and wide layouts](autk-ui/test/vitest/browser/dom/ui-composition.browser.ts).

Moving a chart or a control when space runs out should preserve its instance,
focus, selection and pending work. Recreating it can lose an interaction or
register the same event twice. Check keyboard focus after resizing and after
returning to the original layout. The primary pointer can change while the
host stays the same size. [Grid bindings](autk-ui/src/layout/responsive.ts)
must refresh pixel tracks when [control sizes](autk-ui/README.md#touch-sized-controls)
change. See the [pointer tests](autk-ui/test/playwright/behavior/pointer.spec.ts)
and [responsive workspaces](.doc/RELEASE-NEXT.md#keep-the-same-views-across-screen-sizes).

## Feature identity

### A developer should never have to reconstruct a storage mapping

A map can show all buildings while a chart shows a sorted subset.
The same building must still be selectable in both directions. A developer
who needs a lookup from a feature to a row, mesh slot or GPU offset has found
a gap in the owning API. This applies to custom algorithm authors too.
See the [identity contract](AGENTS.md#feature-identity).

### Establish identity before views diverge

Assign IDs on the shared source before cloning, filtering or projecting it.
Two views that assign IDs independently can appear correct until one changes
order. Forward the top-level `feature.autkId` unchanged for the same entity.
Zero is valid. A conversion to a 32-bit integer can silently alias two IDs.
See the [cross-module regression](test/vitest/browser/integration/db-compute-views.webgpu.ts).
[COMPUTE09](gallery/src/autk-compute/compute09.ts) keeps the [citywide trip clusters](gallery/src/autk-compute/mobility.ts)
fixed when comparing neighborhoods. Group trip IDs by pickup or drop-off
neighborhood and use the same pickup hour for both views so the comparison
changes only the spatial grouping.

### Restore a saved analysis by meaning

Session IDs connect views of the same identified source. A later independent
load can assign different values. Persist a stable domain key such as a parcel
code, then resolve it to the current session ID when restoring a bookmark.
Keep a source key distinct from an ID even when both happen to be numeric.
See [identity across views](.doc/RELEASE-NEXT.md#carry-identity-across-views).

[COMPUTE16](gallery/src/autk-compute/pharmacy-routes.ts) resolves street links
by OSM node key once per session. Share the identified network across both
scenarios and follow predecessor IDs along the original street geometry.
Tracing from an intersection back to a facility assumes bidirectional links.
For directed networks, reverse the links before computing access to facilities.

### Decide whether a query creates entities

A sort, filter or projection can preserve identity. A split or aggregate
creates entities that need fresh IDs and provenance. Use DB's `deriveLayer`
modes to express that distinction. A join that repeats a retained entity
needs an explicit decision about the output. Callers should never maintain
the reserved storage column.
See [derived layers](autk-db/README.md#feature-identity-in-duckdb).

### Preserve the entity behind each visual mark

Picking a wall or roof of a multipart building should identify the building
once. A grouped chart mark can represent many contributing features. Keeping
only its first contributor makes linked selections incomplete. Whole-mark
hover temporarily covers the selected share without changing the IDs.
Match overlays by mark provenance so the selection survives a redraw or
a change of hover target. See the [Map](autk-map/README.md) and
[Plot](autk-plot/test/vitest/browser/dom/bar-category-color.browser.ts) checks.

When a linked view highlights part of a histogram bar, the next click normally
toggles whole marks. Use `replaceLinkedSelectionOnClick: true` for a fresh
selection so unrelated trips in a partially highlighted hour stay out.
See [PLOT12](gallery/src/autk-plot/plot12.ts) and its
[selection test](gallery/test/playwright/e2e/plot-examples.spec.ts).

### Keep asynchronous inputs consistent

Compute once packed attributes before yielding and read geometry or neighbors
again afterward. Reordering the collection mid-request could change shortest
paths and even the sign of Moran's I. A shallow array copy still exposes nested
mutations. Capture the data needed by the operation at submission and test
mutations while work is pending. Compare outputs by ID.
See the [WebGPU regression cases](autk-compute/test/vitest/browser/webgpu/algorithms/identity.webgpu.ts).

### Keep GPU references opaque

A custom algorithm can return predecessors through `featureReferences` and
`references`. Operations such as `gpu.gatherFeatures` follow those references
on the device. A missing predecessor has its own meaning and must remain
distinct from a reference to feature zero.
See the [custom algorithm example](autk-compute/README.md#return-feature-references-from-custom-algorithms).

### Reuse validation within a stable operation

One validated snapshot can serve several passes over the same data. A later
operation may receive the same collection object with different membership,
order, feature objects or IDs. Caching by object identity alone can return
a valid-looking result for the wrong feature.
See [Compute migration guidance](autk-compute/README.md#migrating-feature-workflows).

## Analytical correctness

### Keep building geometry and shadow samples consistent

Use [Core's wall resolution](autk-core/src/building-feature.ts) before estimating
heights so empty cells cannot hide measured levels or inherited values.
Earcut normalizes winding. Reverse the emitted floor triangles in both mesh
paths so the [shadow sampler](usecases/test/vitest/node/unit/shadows/shadow-profiler-scene.test.ts)
keeps undersides out of the roof area. Check [signed normals](autk-core/test/vitest/node/unit/triangulator-buildings.test.ts)
because matching mesh buffers alone can miss a shared orientation error.

### Keep the camera frame independent of target distance

Two targets along one ray should give the same visible area. Normalize the
[view direction](autk-compute/src/pipelines/render/viewpoint.ts) before choosing
the up vector. An absolute horizontal distance threshold can rotate a nearly
vertical view and move objects outside the frame. See the [corner coverage
test](autk-compute/test/vitest/browser/webgpu/pipelines/render/render.webgpu.ts).

### Bound render work by draws and triangles

A camera sample draws the entire scene. Separate tiles can share a pass, but
all their indexed draws count toward WebGPU's pass limit. Many small objects
can reach that limit before the triangle target. Keep the one-sample minimum
specific to the triangle target. See the [batch calculation](autk-compute/src/pipelines/render/batch.ts)
and [split visibility checks](autk-compute/test/vitest/browser/webgpu/algorithms/resident.webgpu.ts).

### State what a measurement represents

A projected road length, a distance between centroids and a geodesic distance
answer different questions. Check the projection, units and geometry used by
the calculation before writing a label. The visible explanation and runnable
program should use the same definition.
See [workspace coordinates](.doc/RELEASE-NEXT.md#use-one-projected-workspace).

[COMPUTE01](gallery/src/autk-compute/compute01.ts) uses the same local
metric projection in DB and Map. [Compute packs geometry as float32](autk-compute/src/workspace/stdlib/data/geometry-encoding.ts).
Large absolute coordinates can round away short edges before WGSL computes
their lengths. For local measurements, choose a nearby origin before upload
and compare the GPU results with double-precision lengths in that projection.
For [sight lines](gallery/src/autk-compute/sight-lines.ts), use the same
[projected import](gallery/src/autk-compute/downtown.ts) for live and copied
data. Rounding before reprojection can change a grazing hit. Exclude the
target building so its own walls cannot count as obstructions.

[COMPUTE15](gallery/src/autk-compute/compute15.ts) samples each raster cell
at its center, starting in the southwest. [Map's texture coordinates](autk-core/src/triangulator-raster.ts)
put the first row at the southern edge. Use the same convention when querying
the grid so a north-up display and the point under the cursor agree.

[COMPUTE12](gallery/src/autk-compute/compute12.ts) casts finite rays to
[verified shoreline vertices](gallery/scripts/prepare-waterfront.mjs).
Count each building once per ray. Several buildings can block the same view,
so use `blockedCount` for the overall fraction and check `truncated` before
ranking. [COMPUTE06](gallery/src/autk-compute/compute06.ts) uses directional
shadow maps for shade duration.

[COMPUTE02](gallery/src/autk-compute/compute02.ts) uses `pitchDeg: 90` for an
upward image. [Directions count samples](autk-compute/src/pipelines/render/viewpoint.ts).
Report visible pixels within the field of view. A hemispherical sky view
factor would require different sampling and weighting.
For horizontal views, missing ground can inflate sky visibility.
[COMPUTE03](gallery/src/autk-compute/window-scene.ts) cuts water and parks out
of neutral ground to avoid competing surfaces. The [copy](gallery/scripts/prepare-window-scene.mjs)
uses the same scene with fresh session IDs and computes its own scores.

### Keep the analytical population explicit

A sample can omit the only record that satisfies a predicate. When the user
asks about the full population, run the predicate against the full layer.
An empty ID filter matches nothing. Omitting the filter selects all records.
See [DB filtering](autk-db/README.md#filter-stored-vector-features).

For proximity joins, check that the first spatial table's workspace extent
keeps every candidate within the search radius. [PLOT07](gallery/src/autk-plot/plot07.ts)
lost a nearby street when reports set the bounds. It now loads each reference
layer first in a separate workspace. [Daily reference counts](gallery/test/playwright/e2e/plot-examples.spec.ts)
check both joins against the full source files.

For [COMPUTE10](gallery/src/autk-compute/trips.ts), a seeded split by source
trip key keeps the same rides in the test set after reordering. Compare
models on those rides and filter predictions without refitting. Mean signed
error can hide large misses in opposite directions, so the [map](gallery/src/autk-compute/compute10.ts)
pairs local bias with mean absolute error.
[COMPUTE17](gallery/src/autk-compute/calibration.ts) keeps the Manhattan Brier
scores fixed when filtering by neighborhood. Calibration compares the mean
prediction in each interval with its observed rate. A single trip's residual
cannot establish calibration. See the [linked views](gallery/src/autk-compute/compute17.ts).

[COMPUTE11](gallery/src/autk-compute/compute11.ts) keeps each window’s ID
and contributing trip IDs through plotting. For overlapping sets, compute
coverage from the intersection of trip IDs divided by the receiving window’s
trip count. A ratio of mean durations cannot recover membership. See the
[shared-trip checks](gallery/test/playwright/e2e/compute.spec.ts).

[COMPUTE13](gallery/src/autk-compute/compute13.ts) compares normalized hourly
profiles with one reference at a time. Multiplying by that single transposed
vector gives one score per feature, so `gpu.readById` can link scores to
polygons without relying on matrix row order. The [browser test](gallery/test/playwright/e2e/compute.spec.ts)
reverses the polygons and checks the rankings against the original reports.

[COMPUTE14](gallery/src/autk-compute/compute14.ts) keeps isolated cells in
global Moran’s I with zero spatial lag. Their neighbor mean is undefined,
so omit only their scatterplot dots. Use the same adjacency graph for the
map outlines, cell means and test. See the [PySAL comparison](gallery/test/vitest/browser/integration/compute-inputs.webgpu.ts).

### Preserve the meaning of a brush

A range of 2,000–5,000 should stay fixed when a numerical axis doubles.
Store data bounds for that question. A fraction of a ranking instead calls
for normalized bounds. Keep the original query bounds when the visible
brush clips to the chart. Expensive work can wait for the end of the gesture.
See [restoring a brush](autk-plot/README.md#restoring-a-brush).

Track a brush by its [own contact](autk-plot/test/vitest/browser/dom/touch-lifecycle.browser.ts).
Cancellation restores the prior origin, IDs, shares and extents. Replaying
unchanged IDs with `setSelection` clears a peer's local brush. For links that
share IDs alone, skip that write and keep Clear explicit. See the [PLOT13
regression test](gallery/test/vitest/browser/integration/touch-charts.browser.ts).

A scatterplot brush can intersect the edge of a point outside a numeric range.
For a measurement query, [PLOT13](gallery/src/autk-plot/touch-charts.ts)
checks the unrounded values against the final data bounds and replays the
rectangle with the matching IDs. [Central Park](gallery/test/playwright/e2e/touch.spec.ts)
has a perimeter just below 10 km and would otherwise be included on small screens.

### Separate proposed APIs from available ones

A proposal in [the planning directory](.doc/next/) can contain plausible
TypeScript that has never shipped. Verify exports before using it in a lesson.
The [scheduling proposal](.doc/next/06-ASYNC-UPDATES.md) and [style proposal](.doc/next/12-VISUALIZATION-STYLE-API.md)
describe design options. The [benchmark plan](.doc/next/08-BENCHMARKS.md)
separates analytical correctness, authoring effort and runtime cost.

## Gallery

Use [autark-gallery](.agents/skills/autark-gallery/SKILL.md) to plan coverage,
consolidate overlapping tasks, create a lesson or refine a layout. Use the
[transition checks](.agents/skills/autark-gallery/references/visual-design.md#inspect-transitions)
when reviewing a rendered example. A working control can still move adjacent
panels or stretch the map. The [focused browser check](gallery/test/playwright/e2e/lesson.spec.ts)
runs the displayed program independently because a working page can hide
a missing import or a dependency on a page control.

### Keep Gallery addresses stable

Give each example the next two-digit number in its primary module in the
[catalog](gallery/catalog.ts). For example, MAP01 uses
`src/autk-map/map01.html` and `map01.ts`. Keep IDs stable when changing titles
or ordering so bookmarks and documentation continue to work. The
[previous addresses](gallery/previous-pages.ts) only cover the migration.

### Use real data in every Gallery example

Never build a Gallery example with toy, invented or synthetic data. Use a real
dataset or a documented subset that preserves the source's meaning. Cite the
source so readers can verify the data and apply the lesson to their own work.
Review existing examples individually. See how [MAP03](gallery/src/autk-map/map03.html)
credits the original storm bulletin and the basemap separately.

### Teach one capability in a recognizable analysis

[PLOT13](gallery/src/autk-plot/touch-charts.ts) compares neighborhoods of
similar area with different perimeters. The map explains the outlines.
Link selection independently of the camera so a brush preserves the
reader’s view. The [touch tests](gallery/test/playwright/e2e/touch.spec.ts)
check both directions and explicit framing.

For UI, choose a visually interesting example that already works without Autark UI.
Reuse its data, visualization, task and layout. Add one specific UI capability
so readers can compare the two pages and see exactly what changed.
A standalone widget demonstration loses this context. A complete new dashboard
makes the individual capability hard to identify.

Use the default Map style and load the study footprint as `surface` below
`parks` and `water` so the land ends at the data boundary. The `light` preset
gives background and surface the same color. See [COMPUTE16](gallery/src/autk-compute/compute16.ts)
and its [rendered color check](gallery/test/playwright/e2e/compute.spec.ts).

### Consolidate UI variants by task

Keep one independently runnable page per distinct reader task. Integrate related
controls in that page when they support the same analysis. UI02 clears and
restores a brush. UI03 switches and moves charts, while UI04 arranges and
resizes both charts at once. [UI06](gallery/src/autk-ui/ui06.ts) shares the trip
filter across controls and accepts only current results. Keep its quick choices
in one row, the interval in a popover and Clear areas with the map. Use a
native grid gap to separate filters from the views. Use library components for
[anchored help](gallery/src/autk-ui/ui04.ts), [summary navigation](gallery/src/autk-ui/ui07.ts)
and [destination menus](gallery/src/autk-ui/ui08.ts). Keep their lower-level equivalents in the guide. Keep the [catalog](gallery/catalog.ts) in numeric
order and link the original analysis first. Map the earlier U01–U24 codes in
[previous pages](gallery/previous-pages.ts) so named links and search still
reach the combined lesson. Reused numeric URLs follow the new UI01–UI12
sequence unless a [saved parameter](gallery/redirects.ts) identifies the
original analysis. The [browser tests](gallery/test/playwright/e2e/workspace.spec.ts)
exercise migrated interactions. The [UI contract test](gallery/test/vitest/node/integration/ui-examples.test.ts)
checks public calls in the lessons, shared layout and [guide](autk-ui/README.md#connect-existing-dialogs-and-popovers)
separately. See the [coverage study](.doc/AUTK-UI-COVERAGE.md) for the current scope. Keep form inputs and bindings for existing dialogs in the guide so
[UI05](gallery/src/autk-ui/ui05.ts) can show a panel for direct edits and a separate modal for comparison.

Use [native layouts and default styles](.agents/skills/autark-gallery/references/visual-design.md#show-the-default-autark-ui-design)
in every Gallery example using Autark UI, including PLOT13. Mount map tools in
[floating slots](gallery/src/autk-ui/map-layout.ts) and scope Gallery fallbacks
outside UI roots so readers see the same components as in the standalone code.
[UI10](gallery/src/autk-ui/ui10.ts) starts compact. Place its width control in a
separate map slot so it stays accessible while the toolbar changes size.
Use [`data-hide-when-ready`](gallery/src/example.ts) in headers that already have
controls to keep loading and error messages without a redundant ready label.
The centered toolbar can use the [full row](autk-ui/src/styles/layout.css) when both top corners are empty.
Place actions in their panel header or a toolbar. Use the [panel footer](autk-ui/src/layout/workspace.ts)
for hints and readouts so [both bars](autk-ui/src/styles/layout.css) align with or without controls. Use the linked views themselves
for selection feedback, as in [UI02](gallery/src/autk-ui/ui02.ts).

Enable resizing per destination in [UI03](gallery/src/autk-ui/ui03.ts). A standalone
[grip](autk-ui/src/styles/responsive.css) leaves the whole separator draggable.
In [UI04](gallery/src/autk-ui/ui04.ts), make the two charts one resizable grid
region so the separator spans the stack and stays clear of both plots.
Contain the map body's intrinsic size so the canvas aspect ratio cannot
[stretch the row](gallery/test/playwright/e2e/workspace.spec.ts) as its width changes.
Use the visible tab's dimensions for [both charts](gallery/src/autk-plot/linked-charts.ts).
Plot handles width automatically. When height changes, replay the normalized
brush with the selected IDs so docking the panel preserves the comparison.
For [UI12](gallery/src/autk-ui/ui12.ts), scale the selected building in a
temporary layer under its existing ID. Hiding the original during the preview
keeps its geometry intact and makes Reset reversible.

### Preserve the original lesson

MAP01 loads GeoJSON layers. UI09 adds loading feedback and a retry action to
that same task. Retrying must request the same geometry. MAP01 should still work
without the addition. UI02 similarly adds a way to clear a linked selection
on the original scatterplot.
The [Gallery implementation](https://github.com/urban-toolkit/autark/commit/38e213f894a5c17e2efb56168aaa0f4f9e86aec8)
is a reference for these pairings. Check the local [catalog](gallery/catalog.ts)
before assuming a revision contains them.

### Keep the lesson layout stable

Keep the visualization and controls in place. Below them, preserve this order.

1. [API in focus](gallery/code.ts) highlights the single API call at the heart
   of the lesson. Assume setup and inputs are available. For example, MAP05
   shows `map.setSkipped` with feature IDs to hide them and with `[]` to restore them.
2. [Minimal runnable example](gallery/source.ts) is collapsed by default.
   Include only what a reader needs to run that operation independently
   and observe its result, including required setup and cleanup.
3. **Related examples** with the original example first for a UI addition.
4. The shared footer.

The UI lesson tests at `38e213f8` limit the focus excerpt to four lines.
Keep long setup code in the runnable example. Avoid changing shared page
layout to accommodate a single lesson.

For a free map position, [COMPUTE07](gallery/src/autk-compute/compute07.ts)
uses `screenToLonLat` with canvas-relative CSS pixels. Observe pointer gestures
in capture phase because [map navigation](autk-map/src/events-mouse.ts)
consumes them. Verify that dragging leaves the viewpoint unchanged.
For [linked group selection](gallery/src/autk-compute/compute08.ts), use
`pickOn: 'both'` to read `hit` from [click events](autk-map/src/types-events.ts).
The resulting selection can omit the clicked point if the group was already
highlighted. Restore the group from its `sourceAutkIds` and the visible IDs.

### Verify what readers copy

Outside `autk-ui` lessons, keep page-specific controls, panel logic and UI
instructions out of both blocks. Use literal parameter values and include
rendering hosts or native interactions only when the capability requires them.
Readers should be able to try the API without recreating the Gallery interface.

For Plot, highlight a distinct operation in each lesson. For example,
[PLOT03 and PLOT06](gallery/code.ts) show partial selection and restoring
a brush in data units. Keep the constructor in the runnable program when
another call is the focus. Create the rendering host in the runnable
program. Keep a map only when
linking to it is the lesson, as in PLOT09. The [standalone checks](gallery/test/playwright/e2e/plot-examples.spec.ts)
exercise the displayed code on a blank page so missing data preparation
or a dependency on Gallery markup is visible.

Exercise the main interaction as well as startup. In DB09, query taxi flows
in both directions. In COMPUTE01, switch inputs and switch back to catch
duplicate map legends and attribution. When a selection starts GPU work,
ignore late results and errors after the selection changes or clears.
Delay a result in the [COMPUTE04 test](gallery/test/playwright/e2e/compute.spec.ts)
to verify that the map still reflects the latest selection. Check the
[review](.doc/GALLERY-REVIEW.md) against the current code before treating
an old finding as open.

## Testing

### Refresh the built-in Plot templates

After changing a built-in plot or transform, run `node usecases/scripts/lab-templates.mjs`
so Try It Yourself uses the same code as the library. The
[template test](usecases/test/vitest/node/unit/provenance/lab-templates.test.ts)
compares the generated module with the package sources.

### Keep iteration feedback proportional to the edit

Ten small edits to a Gallery lesson should not repeat a repository-wide run
ten times. Use `test:dev` between batches and `test:task` at task completion.
They keep separate successful checkpoints per worktree. A preview with
`-- --plan` shows the selection without consuming pending changes.
See [local development](test/README.md#local-development).

### Know what a clean result means

An empty local plan can mean that nothing changed since the last success.
After a commit, the default comparison with HEAD may also be empty. Use
`--base=main` on a feature branch to include committed changes. Use
`--fresh` for changed external conditions. A dynamic import or indirect
consumer can require a focused browser or WebGPU check beyond the plan.

### Use one test selection policy

Development, task, PR and ordinary main checks share the [selector](test/impact.mjs)
and [ownership rules](test/owners.mjs). A library change checks that package,
its integration boundaries and Gallery. Keep each application and the tutorial
independent so an unrelated edit never triggers a city import. Combine owners
for shared inputs and mixed edits. Push checks ignore development checkpoints.
Keep main pushes and manual CI selective regardless of publication settings.
Start [release verification](.github/workflows/verify-release.yml) explicitly on main
so only an authorized candidate can supply archives to staging and finalization.
See the [release procedure](.doc/NPM-RELEASE.md) and [policy tests](test/vitest/node/integration/ci-policy.test.mjs).

## Collaboration

### Separate concurrent work

Keep `autark` on `main` so agents can work in parallel without switching
branches under each other. Follow the [worktree convention](AGENTS.md#git-and-pull-requests)
to pair each feature with its own folder, such as `feat/gallery` in
`autark-branch-gallery`. New branches start at the local `main` commit.
Advancing local `main` changes the starting point for other tasks. Keep verified
work on the task branch until the user explicitly requests integration into
`main`. A push request defaults to the task branch. Publishing `main` needs
explicit authorization. Follow the [integration and cleanup steps](AGENTS.md#finish-a-task)
to preserve pending work until [CI](.github/workflows/ci.yml) passes on `main`.

### Keep one commit per pull request

Squash each PR into one Conventional Commit with its integration fixes,
tests and documentation. Include the PR number and credit contributors.
This keeps each PR easy to review or revert independently. Follow the
[local verification workflow](AGENTS.md#finish-a-task) before publishing.

### Preserve decisions across branches

Agents see the memory in their own checkout. A new decision becomes available
to another branch when the change is shared through Git. Reconcile overlapping
entries by checking the implementation and the reason for each decision.
Keep a single current explanation and preserve unrelated edits.

### Put new information where it will be used

[AGENTS.md](AGENTS.md) defines working rules. This file explains lasting choices
and lessons. Keep future proposals in [.doc/next](.doc/next/) and user-facing
migration details in the [release notes](.doc/RELEASE-NEXT.md). Use Git history
for completed audits, retired plans and past measurements.
