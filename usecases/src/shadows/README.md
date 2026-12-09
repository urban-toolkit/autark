# Manhattan Shadow Profiler

This experimental use case loads the local `mnt-administrative-geocode-coastlines.osm.pbf` using a WGS84 bounding box from Union Square down to Lower Manhattan's southern tip (`[-74.020, 40.700, -73.972, 40.742]`). The rectangle also catches nearby Brooklyn and Jersey City waterfront across the rivers; those buildings act as casters too. It does **not** load the old Chicago shadow CSV, join fixed monthly measurements, or compute shadows during startup. Choose a UTC date and time and click **Compute GPU preview** to run an instantaneous or accumulated query.

## Data and geometry

The map and calculation use the same building collection. OSM building features and parts tagged `man_made=pillar` are excluded; untagged pillars and other structures can remain. Missing or unusable heights receive deterministic, building-ID-seeded estimates based on the loaded valid heights, with variation bounded to 25% of the mean or one standard deviation, whichever is smaller. These are guesses, not measurements. The status reports estimated and skipped buildings. Buildings outside the loaded area cannot cast shadows, and incomplete geometry or heights make the result incomplete.

`scene.ts` reprojects the geometry into UTM zone 18N (`EPSG:32618`) for Manhattan. The sun position is calculated at a fixed Manhattan reference point and its true-north azimuth is rotated into the UTM grid. This approximates the sun direction as constant across the loaded area. Input times are UTC; local daylight-saving transitions are not modeled.

## Shadow preview

The preview uses a 256 × 256 ground grid over the bounding rectangle of the loaded data, including water and land across the rivers. Every retained building triangle is a caster; roof and facade triangle centroids are receivers. Building colors represent area-weighted averages across those samples, not per-face values. Back-facing surfaces count as shaded.

The GPU uses a conventional 4096 × 4096 directional depth map with a 1 m bias. Raster resolution, bias, and one sample per surface triangle can produce false or missed shadows. This is **not** the paper's optimized forward or inverse accrual algorithm, nor the contribution of a particular building to a ground ROI.

Accumulated queries use 15-minute midpoint samples, up to 24 hours per day for 31 consecutive UTC days. Mean daily total is averaged over requested days; maximum daily continuous is the longest uninterrupted run within any one daily window. Nighttime breaks runs. Longer queries may be slow: each sample is computed independently. Progress is shown, and cancellation takes effect between GPU samples.

`reference.ts` and `instant.ts` retain independent CPU and direct GPU ray-triangle baselines for validation. Some legacy Chicago reference fixtures and fixed-period source files remain in the repository but are not used by this app.

## Verification

```sh
./node_modules/.bin/vitest run usecases/test/shadow-profiler-*.test.ts usecases/test/shadows-{bindings,map}.test.ts
node autk-compute/test/run-webgpu.mjs /usecases/test/shadow-profiler-depth.webgpu.ts
npm run build --workspace=usecases
```

Historical Chicago benchmark scripts are retained as reference fixtures and do not measure the current Manhattan workload.
