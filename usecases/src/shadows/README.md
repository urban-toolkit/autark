# Manhattan Shadow Profiler

A browser version of the Shadow Profiler (Miranda et al., *Shadow Accrual Maps*, IEEE TVCG). It loads all of Manhattan from the local `mnt-administrative-geocode-coastlines.osm.pbf`, clipped to the administrative boundary (`config.ts`), and computes how long the ground and the buildings are in shadow over a chosen period. Nothing is computed at startup: choose dates and hours, then click **Run**.

## Using it

- **City** shows time in shadow across Manhattan. Pick a period (a solstice or equinox, a 90-day season, a full year, or custom dates of up to 366 days) and a daily window (a preset or custom hours, up to 24 a day). **Gross** is the mean daily total in shadow; **Continuous** is the longest uninterrupted shadow on any one day.
- **Local** inspects a drawn polygon: its shadow statistics and, with **Analyze**, the buildings that cast its shadow. **Overlap** credits every building along a shaded ray, so the contributions can add up to more than the shaded area; **Nearest caster** credits only the closest, so they partition it.
- **Impact** edits the scene and compares it with the original. Demolish a building, replace it with a design of one to six stacked blocks (each sized as a percentage of the original footprint's bounds and centered on it), or draw a new footprint. **Compare proposed − baseline** runs both scenes on the same grid and sun samples and maps the difference in minutes per day: red where shadow is added, blue where it is removed.
- **Monthly** computes a profile for the drawn polygon on the 21st of each month, with an editable weight per month from −1 to 1, and an annual weighted score.

Dates and times are New York wall-clock time (`America/New_York`). Each day starts at the same local time, also across daylight-saving changes: a time that does not exist moves forward past the gap, and a repeated time uses its first occurrence.

One computation runs at a time; **Cancel** stops it between steps. If the scene is edited while a computation runs, its result is dropped and the status asks to run it again.

## Data and geometry

The map and calculation use the same building collection. OSM building features and parts tagged `man_made=pillar` are excluded; untagged pillars and other structures can remain. Missing or unusable heights receive deterministic, building-ID-seeded estimates based on the loaded valid heights, with variation bounded to 25% of the mean or one standard deviation, whichever is smaller (a part raised above the ground adds its base height). These are guesses, not measurements. The status reports estimated and skipped buildings. Buildings outside the loaded area cannot cast shadows, and incomplete geometry or heights make the result incomplete.

`scene.ts` reprojects the geometry into UTM zone 18N (`EPSG:32618`). The sun position is calculated at one reference point (`MANHATTAN_CENTER`, in Central Park) and its true-north azimuth is rotated into the UTM grid, so the sun direction is taken as constant across Manhattan.

## How shadows are computed

The ground is a 512 × 512 grid over the bounding rectangle of the loaded layers, water included, so its cells are tens of meters across and not square. Every building triangle casts shadow; the centroids of roof and facade triangles are receivers, and building colors are area-weighted averages of those samples, not per-face values. Surfaces facing away from the sun count as shaded.

Each sun direction is tested with a 4096 × 4096 directional depth map and a 1 m bias. At city scale a texel covers several meters, so the resolution, the bias and one sample per triangle can produce false or missed shadows near edges and on large flat roofs.

Samples are taken every 15 minutes, at the middle of each step (every 30 minutes for the monthly profile and for attribution). A continuous run ends at night and at the end of each day's window.

**Sun-direction clustering.** As in the paper's sun-direction graph, longer queries do not compute every sample separately: sun directions within a tolerance are merged, each cluster is computed once at its mean direction, and the results are stitched back into daily totals and runs (`direction-graph.ts`). The tolerance is 0° for one day (only identical directions merge), 2° from 2 to 31 days, and 5° beyond that. This is what makes seasonal and full-year queries fast. The cost is that a sample may be evaluated at a direction up to about twice the tolerance away, which can move the tip of a tall building's long shadow by tens of meters. Shadow masks are cached per direction (up to 512) under the scene revision, grid and direction, so repeated and baseline queries reuse them. The status line reports how many directions were computed and how many came from the cache.

Attribution traces rays on the CPU, with bounding-box acceleration, from at most 140 cells of the drawn polygon, using the same clustering.

`forward.ts` and `inverse.ts` implement the paper's forward and inverse accrual on the GPU; the app does not use them yet. `reference.ts` and `instant.ts` keep CPU and direct GPU ray-triangle baselines for validation. The Chicago fixtures and CSV in the repository are not used by this app.

## Verification

```sh
./node_modules/.bin/vitest run usecases/test/shadows
node autk-compute/test/run-webgpu.mjs /usecases/test/shadows/shadow-profiler-depth.webgpu.ts   # likewise area, instant, forward, inverse
npm run build --workspace=usecases
```

The `.webgpu.ts` tests run in headless Chrome. `shadow-profiler-benchmark.webgpu.ts` is a manual benchmark on the Chicago data and does not measure the current Manhattan workload.
