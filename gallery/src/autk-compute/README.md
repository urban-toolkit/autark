# Compute gallery

Open the [Compute examples](../../index.html?module=autk-compute) in a WebGPU browser. From the repository root, run

```sh
make dev APP=gallery OPEN='/index.html?module=autk-compute'
```

The gallery groups examples by the first module in each [catalog entry](../../catalog.ts). Search also matches supporting modules. The Compute section includes four earlier examples hosted under the Map directory and the thirteen studies below.

Twelve examples use New York City data. The clinic network is synthetic. Change one control, inspect the result, then open **API in focus** and **Complete runnable example**. Search the index for an operation such as `k-means`, `raycasting` or `matrix`.

For a single API operation with small inputs and an expected output, see the [Compute example guide](../../../.doc/archive/compute/EXAMPLES.md).

## Choose an example

| Page | Try this | Implementation |
| --- | --- | --- |
| [A10 · Sight lines](raycast.html) | Raise the target across from Pier 11. Which building still blocks the view? | [ComputeRaycast](raycast.ts) compares any hit, closest hit and all distinct buildings. |
| [A11 · Street shade](sunlight.html) | Find streets with several short periods of shade by comparing total and continuous minutes. | [ComputeRender and ComputeGpgpu](sunlight.ts) sample solar directions and reduce ordered shadow masks. |
| [A12 · Skyline](skyline.html) | Change the observer height. Does the building covering the most pixels also appear in the most views? | [ComputeRender](skyline.ts) measures object coverage across eight overlapping views. |
| [A13 · Traffic crashes](collisions.html) | Switch from reports to pedestrian injuries and select a two-hour period. | [Grouped and collection reductions](collisions.ts) evaluate custom WGSL and retain the source feature IDs for each cell. |
| [A14 · Taxi clusters](clusters.html) | Add fare to the clustering inputs and inspect the new group averages. | [A registered algorithm](clusters.ts) combines standardization, K-means and reductions using GPU-resident cluster labels. |
| [A15 · Taxi fares](fares.html) | Remove trip duration and compare both models with the training median on the same held-out rides. | [Linear regression](fares.ts) trains, serializes and restores a model, then summarizes prediction errors. |
| [A16 · Airport travel times](airport-windows.html) | Compare one-hour and overlapping departure windows for JFK and LaGuardia. | [Feature sets](airport-windows.ts) use session IDs to include a ride in multiple windows. |
| [A17 · Shadow casters](casters.html) | Credit every intersected building. Why do the rankings change while the fraction in shade stays fixed? | [Raycast and scatter](casters.ts) count shaded rays once and accumulate building credit across GPU passes. |
| [A18 · Parking complaints](parking.html) | Compare the most and least similar ZIP codes for the same neighborhood. | [GPU matrix operations](parking.ts) build hourly profiles, normalize them and multiply by their transpose to cache pairwise cosine similarities. |
| [A19 · Spatial clustering](moran.html) | Compare edge neighbors with diagonal neighbors for fares and durations. | [Global Moran’s I](moran.ts) tests positive spatial association with 999 permutations and reuses the same graph for a spatial lag plot. |
| [A20 · Pickup density](density.html) | Increase bandwidth to smooth pickup concentrations. | [KDE](density.ts) predicts density on a separate grid. |
| [A21 · Clinic access](access.html) | Close a bridge or add a clinic. | [Shortest paths](access.ts) trace a route on a weighted grid with one or more sources. |
| [A22 · Long rides](long-trips.html) | Compare probabilities on 3,000 held-out trips. | [Regression pipelines](long-trips.ts) use training-only scaling, a correlation matrix and an external Brier score algorithm. |

## Reading the results

- **Buildings and streets** come from the bundled Lower Manhattan extract © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). [Scene preparation](downtown.ts) uses UTM zone 18N. Missing heights, invalid buildings and the extract boundary affect visibility. [Street observations](street-samples.ts) sample points above flat ground. The solar paths are approximate. The reported percentages describe samples, with no weighting by street length or surface area.
- **Traffic crashes** come from a [1,000-report NYC Open Data sample](../../scripts/NYC-COLLISIONS-DATA.md). The heatmap includes reports without a borough. Comparing counts does not account for differences in traffic volume.
- **Yellow taxis** use two datasets. [The 2015 Manhattan sample](../../scripts/prepare-manhattan-taxi.mjs) supplies 14,997 positive-fare trips. Distance is straight-line separation between endpoints. The [January 2024 TLC extract](../../scripts/TAXI-DATA.md) supplies airport trips to six selected Midtown zones. Windows group departures by local hour and can wrap past midnight.
- **Parking complaints** use [NYC 311 records](../../public/data/parking.csv) for January 1–10, 2025. The comparison includes 12,067 reports in 97 ZIP codes with at least 50 reports each. Similarity measures the distribution of reports over the day. Reporting behavior affects that distribution.

## Running the code

[Study controls](study.ts) handle loading, updates and cleanup. [Lesson source](lessons.ts) assembles the displayed TypeScript from the live modules. To run a copied program in Vite, install its imported packages, copy the referenced files from [the gallery data directory](../../public/data) into `public/data`, and load the module on an empty page. For OSM examples, register `autarkDbAssets()` from `@urban-toolkit/autk-db/vite` as a Vite plugin.

Run the [browser test](../../test/compute.webgpu.ts) from the repository root to check the index, controls, outputs and displayed source.

```sh
make build
node autk-compute/test/run-webgpu.mjs /gallery/test/compute.webgpu.ts
```
