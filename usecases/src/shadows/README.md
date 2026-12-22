# Manhattan Shadow Profiler

A browser version of the Shadow Profiler (Miranda et al., *Shadow Accrual Maps*, IEEE TVCG). It loads all of Manhattan from the local `mnt-administrative-geocode-coastlines.osm.pbf`, clipped to the administrative boundary (`src/data.ts`), and computes how long the ground and the buildings are in shadow over a chosen period. Startup shows a four-hour summer solstice preview. Choose dates and hours and click **Run** to update it.

## Using it

Open **City → Analysis** to choose the period and metric for all three modes. Change the date and daily window directly in the panel. Select **Run** to refresh the map. Open **Color range** in the map legend to adjust the color range without running another calculation.

The inspector fits its content and scrolls when space is limited. Drag the bottom or side edge on desktop, or the top handle on phones, to set a preferred size. This browser remembers your choice separately for each mode, tab and desktop or phone layout. A smaller window temporarily limits the inspector without overwriting that choice. Double-click a handle or focus it and press Enter to reset that dimension.

On phones, tap **Inspector** to open it over the map. Drag the handle to resize it. The **Map legend** moves with the inspector while the map stays fixed. Drawing a polygon collapses the inspector so the map stays accessible. Completing or canceling the drawing returns to the editor. Tapping a building in Impact opens its editor. Closing the inspector preserves the current analysis mode.

- **City** shows time in shadow across Manhattan. Pick a period (a solstice or equinox, a 90-day season, a full year, or custom dates of up to 366 days) and a daily window (a preset or custom hours, up to 24 a day). **Gross** is the mean daily total in shadow; **Continuous** is the longest uninterrupted shadow on any one day.
- **Local** lets you draw a polygon under **Study area**. A dashed blue outline with white vertex markers shows the selected area on the ground in all three modes. Buildings hide the parts of the outline behind them. City still shows the full map. While you redraw, a dashed orange preview shows the replacement. Finish to replace the area, cancel to keep it, or choose **Clear area** to remove it. Under **Shadow contribution**, select **Overlap** and click **Run** to rank the buildings that cast shade inside the polygon and unlock **Impact**. Select a row to highlight that building. Overlap credits every building along a shaded ray, so contributions can add up to more than the shaded area. **Nearest** credits only the closest building and keeps Impact disabled.
- **Impact** keeps the Overlap map. Deeper reds indicate buildings that cast more time-weighted shade inside the polygon. Unchanged buildings keep their entry colors while you edit. The picked building, additions, and height changes use the map’s highlight color. If the area, period, metric, or buildings change, run **Overlap** again before reentering Impact. Click or tap any building to open its editor.
- **Monthly** shows two plots for the current study area. The first shows shadow area in hectares on the 21st of each month. The second shows that area multiplied by the monthly weight. Blue represents desired shade and red represents undesired shade. The app samples all twelve months during startup. If the year, daily window or building geometry changes, the next visit to **Monthly** refreshes the samples. Open **Weights** below the charts and change a value between −1 and 1 to enable **Recompute**. This updates scores using the stored areas. Links containing `monthly=1` open the tab.

Dates and times are New York wall-clock time (`America/New_York`). Each day starts at the same local time, also across daylight-saving changes: a time that does not exist moves forward past the gap, and a repeated time uses its first occurrence.

### Comparing a proposal

1. Select a building on the map. For a height change on the existing footprint, enter a height in meters and choose **Apply height**.
2. To change the footprint, choose **Demolish**. Close the editor to leave the site vacant, or set the new height and choose **Draw footprint**. The dashed brown line marks the original building. Parcel boundaries are unavailable. The new footprint must overlap the original. Finishing the polygon creates the replacement. Canceling leaves the site vacant.
3. The **Geometry** editor appears after demolition. Set height, width and depth for each of up to six blocks. Removing the base moves the next block down to ground level. The total height updates as you edit. Select a row under **Proposed changes** to revisit that design or a cleared site. Undo restores that building to its original state. **Reset** restores all buildings.
4. Choose **Compare impact** when the proposal is ready. Both scenes use the same grid and sun samples. Red on the ground shows added shade and blue shows removed shade, in minutes per day. Editing a building clears this result and enables another comparison.

Saved Impact links restore the area and rerun Overlap before opening the editor. A link that only requests Impact without a saved analysis opens Local instead.

During a calculation, the map shows progress and a **Cancel** button. Only one computation runs at a time, and cancellation takes effect between steps. If you edit the scene during a computation, the app discards the result and asks you to run it again.

## Reading the application

Start with [main.ts](main.ts). It loads the study area, connects the UI and runs the first preview. The HTML and CSS sit beside this entry point. The implementation lives under [src](src/).

| Follow this question | Read these files |
| --- | --- |
| Which buildings enter the study? | [db.ts](src/db.ts) loads the layers and bounds. [data.ts](src/data.ts) filters pillars and fills missing heights. [geometry.ts](src/geometry.ts) builds local metric triangles with Core. |
| What happens when I press Run? | [ui.ts](src/ui.ts) connects the panels. [ui/analysis.ts](src/ui/analysis.ts) runs the same operations for button clicks and saved links. [ui/view.ts](src/ui/view.ts) defines the URL fields. |
| Which results are still valid after an edit? | [app.ts](src/app.ts) owns the baseline, proposal and active region. [scenario.ts](src/scenario.ts) applies edits by source ID. [app-analysis.ts](src/app-analysis.ts) manages the prepared scenes and sampling settings. |
| Where do the samples come from? | [solar.ts](src/solar.ts) converts local times to instants. [grid.ts](src/grid.ts) places receivers and rotates sun directions into the projected coordinate system. |
| Where does the GPU work happen? | [compute-shadow.ts](src/compute-shadow.ts) requests directional masks from [compute-scene.ts](src/compute-scene.ts). [compute-temporal.ts](src/compute-temporal.ts) reconstructs durations. [compute-attribution.ts](src/compute-attribution.ts) queries which buildings block the sun. |
| How do results reach the screen? | [metrics.ts](src/metrics.ts) summarizes raw samples. [app-results.ts](src/app-results.ts) builds display rasters. [map.ts](src/map.ts) updates the layers and [plot.ts](src/plot.ts) draws the monthly charts. |

**Try a small change.** Run a summer afternoon, draw a region in Local, then move the display sliders. The colors change while the reported minutes stay fixed. Follow `setDisplayRange` in `app.ts` to `previewRaster` in `app-results.ts`. Only the display band changes. Editing a building changes the geometry, so the app discards the proposal scene and its results before the next comparison.

## Data and geometry

The map and calculation use the same building collection. OSM building features and parts tagged `man_made=pillar` are excluded; untagged pillars and other structures can remain. Missing or unusable heights receive deterministic, building-ID-seeded estimates based on the loaded valid heights, with variation bounded to 25% of the mean or one standard deviation, whichever is smaller (a part raised above the ground adds its base height). These estimates introduce uncertainty. DB warns about skipped geometry in the browser console. Buildings outside the loaded area cannot cast shadows, and incomplete geometry or heights make the result incomplete.

`src/geometry.ts` reprojects the geometry into UTM zone 18N (`EPSG:32618`). The sun position is calculated at one reference point (`MANHATTAN_CENTER`, in Central Park) and its true-north azimuth is rotated into the UTM grid, so the sun direction is taken as constant across Manhattan.

## How shadows are computed

The deployed workflow and experimental adapters differ from the published algorithms. The [reproduction plan](../../../.doc/archive/compute/SHADOW-ACCRUAL-REPRODUCTION.md) describes the two target modes, the role of each Autark module and the comparisons needed to establish fidelity.

The ground is a 512 × 512 grid over the bounding rectangle of the loaded layers, water included, so its cells are tens of meters across and not square. Every building triangle casts shadow; the centroids of roof and facade triangles are receivers, and building colors are area-weighted averages of those samples, not per-face values. Surfaces facing away from the sun count as shaded.

Each sun direction is tested with a 4096 × 4096 directional depth map and a 1 m bias. At city scale a texel covers several meters, so the resolution, the bias and one sample per triangle can produce false or missed shadows near edges, on facades and on large flat roofs. In a [two-city comparison](../../../.doc/archive/compute/IMPLEMENTATION-REVIEW.md#shadows), the largest discrepancy after normal checks was 22 of 128 sampled Manhattan roof points at a low sun angle. Treat building results as estimates.

Samples are taken every 15 minutes, at the middle of each step (every 30 minutes for the monthly profile and for attribution). A continuous run ends at night and at the end of each day's window.

**Sun-direction clustering.** As in the paper's sun-direction graph, longer queries do not compute every sample separately: sun directions within a tolerance are merged, each cluster is computed once at its mean direction, and the results are stitched back into daily totals and runs (`src/compute-temporal.ts`). The tolerance is 0° for one day (only identical directions merge), 2° from 2 to 31 days, and 5° beyond that. This is what makes seasonal and full-year queries fast. The cost is that a sample may be evaluated at a direction up to about twice the tolerance away, which can move the tip of a tall building's long shadow by tens of meters. Shadow masks are cached per direction (up to 512) under the scene revision, grid and direction, so repeated and baseline queries reuse them. The status line reports how many directions were computed and how many came from the cache.

**Execution modes.** [Area analysis](src/compute-shadow.ts) uses a prepared `ComputeRender` scene shared across dates. Changing the geometry or grid retires the scene. The monthly profile requests only ground receivers. The app groups solar directions and caches the individual masks. For at least 32 daylight samples and one million receiver observations, [temporal reconstruction](src/compute-temporal.ts) uses `ComputeGpgpu.reduceRuns`. Shorter timelines use the masks on the CPU.

[Source attribution](src/compute-attribution.ts) uses `ComputeRaycast` on up to 140 sampled ground cells. Nearest attribution credits the first building along the ray. Overlap attribution credits each distinct building once. The app retries truncated batches with higher limits and rejects unresolved overflow. The sampling cap and area weights are unchanged.

The default analysis renders unique daylight directions. Pass `method: "forward"` to `computeAreaShadows` for ordered batches of all daylight directions without clustering. The experimental [inverse method](src/compute-inverse.ts) uses ray queries, a custom [projection shader](src/shaders/inverse.wgsl) and GPU bitmask reductions on a ground plane. When several projected sources compete for the same cell and time, the first atomic write receives credit. Use the separate attribution query for nearest or overlapping credit. The original WebGPU depth and brute-force ray implementations live in the [test fixtures](../../test/shadows/).

## Verification

The [viewport test](../../test/shadows/shadow-profiler-viewport.webgpu.ts) uses the public Compute API to render camera pixels, follow a moving wall shadow for 60 minutes and check four instants with rays. Its synthetic projection tests GPU composition independently of the app's solar model and the paper's camera fit.

```sh
./node_modules/.bin/vitest run usecases/test/shadows
npm run test:browser -w usecases -- shadows
node autk-compute/test/run-webgpu.mjs /usecases/test/shadows/shadow-profiler-depth.webgpu.ts   # likewise area, instant, compute, forward, inverse
node autk-compute/test/run-webgpu.mjs /usecases/test/shadows/shadow-profiler-viewport.webgpu.ts
npm run build --workspace=usecases
```

The `.webgpu.ts` tests run in headless Chrome. `shadow-profiler-benchmark.webgpu.ts` is a manual benchmark on the Chicago data and does not measure the current Manhattan workload.
