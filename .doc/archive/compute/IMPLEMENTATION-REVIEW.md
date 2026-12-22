# How accurate and fast are the calculations?

[Compute guide](../../next/05-COMPUTE.md) · [Limits](REFERENCE.md#current-limits) · [All 16 algorithms](ALGORITHM-VALIDATION.md) · [Raw observations](review-observations.json) · [Reproduce the checks](#reproduction)

The original measurements were recorded on December 20, 2026. The PCA, Moran’s I, spatial indexing, KNN and DBSCAN sections report separate runs. Use the fixtures and hardware details when interpreting the numbers. The saved timings describe the measured revision. They have not been rerun for every subsequent API change.

| Question | Observation | Evidence |
| --- | --- | --- |
| Does keeping intermediate values on the GPU help? | At 65,537 rows, the two-stage calculation took 8.2 ms in a workspace and 70.4 ms through two collection calls. The calls also perform different amounts of host work. | [Transfer counts and timing](#composition-and-transfer-costs) |
| How close are predictions to a CPU reference? | The largest absolute error for linear regression predictions was 0.000028 on the synthetic fixture. | [Original four algorithms](#performance-and-numerical-accuracy) |
| Can another author extend the library? | A [nearest-centroid classifier](../../../autk-compute/test/algorithms/classifier.webgpu.ts) trained on 2,048 labeled rows and matched all 513 held-out reference labels. | [Registration](ML-AND-EXTENSIBILITY.md) · [Pipeline replay tests](../../../autk-compute/test/algorithms/lifecycle.webgpu.ts) |
| Can I trust a building's shade estimate? | In the worst sampled Manhattan case, roof classifications differed from rays at 22 of 128 points. | [Shadows](#shadows) · [Depth study](DEPTH-STUDY.md) |
| Can I infer object area from a hit ratio? | In one fixture the same object appeared in 13.89% of views and covered 0.363% of pixels. | [Urbane](#urbane) |

## Composition and transfer costs

The [browser benchmark](../../../autk-compute/test/algorithms/analytics-benchmark.webgpu.ts) standardizes two attributes, fits K-means with two centers and returns labels. Both paths start from the same feature properties. The host path uses two `engine.run` calls, including model export and GeoJSON assembly. The workspace path packs two columns directly, requests row outputs only and reads the final labels. The comparison includes those differences in CPU work. It cannot isolate GPU execution time.

| Rows | Host median ms | Workspace median ms | Host bytes read | Workspace bytes read | Host bytes written | Workspace bytes written | Label differences |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,025 | 9.0 | 6.5 | 12,352 | 4,108 | 16,408 | 8,208 | 0 |
| 16,385 | 22.8 | 7.7 | 196,676 | 65,552 | 262,168 | 131,088 | 0 |
| 65,537 | 70.4 | 8.2 | 786,496 | 262,156 | 1,048,600 | 524,304 | 0 |

Times use five warm runs on the system below. Bytes per run come from mapped read buffers and queue writes at the WebGPU API boundary. They measure requested transfers, independent of how the hardware shares memory. The [raw data](review-observations.json) stores totals over six runs including first use. For 65,537 observations the workspace made three reads. Two four-byte convergence checks preceded the 262,148-byte label read. The host path made eight reads.

[WebGPU regression tests](../../../autk-compute/test/algorithms/resident.webgpu.ts) also check forced multi-batch class and object rendering, coverage, custom model inference, grouped feature programs, prediction, failures and borrowed input lifetimes. They count actual buffer mappings, including any outside the workspace helpers.

## Performance and numerical accuracy

[Benchmark source](../../../autk-compute/test/algorithms/analytics-benchmark.webgpu.ts) · Chrome 159.0.8154.110, Apple Metal 3, Node 26.13.0. Each entry is the median wall time in milliseconds over five warm measurements. The JSON also records the first invocation of each case. For example, K-means with eight centers and 65,537 rows took 30.3 ms on first use and 27.4 ms warm. Driver caches may persist across runs.

| Algorithm | API, 1,025 rows | API, 16,385 rows | API, 65,537 rows | Workspace, 65,537 rows | JS, 65,537 rows |
| --- | ---: | ---: | ---: | ---: | ---: |
| Descriptive statistics | 4.9 | 9.2 | 22.7 | 2.9 | 3.80 |
| Standardization | 4.1 | 9.9 | 28.0 | 2.7 | 6.87 |
| Linear regression | 10.8 | 17.8 | 39.5 | 5.7 | 1.40 |
| K-means, k = 2 | 5.0 | 9.9 | 27.8 | 4.1 | 1.70 |
| K-means, k = 8 | 4.8 | 10.0 | 27.4 | 4.2 | 3.13 |

- **API** runs `engine.run` with preidentified GeoJSON features and includes validation, extraction, upload, execution, readback and construction of results.
- **Workspace** invokes `gpu.run` on preloaded matrices, reusing pipelines and reading the final output or summary. It skips optional model export and metrics. The difference includes several costs and cannot isolate transfer time or shader time.
- **JS** computes a float64 reference on extracted property records without GeoJSON output assembly. Each timed sample averages 50 calls at the smallest size and three at larger sizes. The two-predictor regression uses a closed-form solution. These baselines have different overheads and do not establish a hardware speedup.

The fixture uses binary fractions, two noisy bands and eight separated groups. Seeds deliberately place one initial center in each expected group. Both K-means configurations converged in two iterations at every size. The benchmark recomputes the complete Lloyd iterations on the CPU. It tests neither arbitrary initializations nor convergence rates for overlapping populations.

| Comparison across all sizes | Largest error | Test limit |
| --- | ---: | ---: |
| Count, extrema, mean, population variance and standard deviation, absolute | 2.57e-5 | 1e-4 |
| Standardized values, absolute | 2.03e-7 | 1e-5 |
| Regression predictions, absolute | 2.80e-5 | 1e-4 |
| Slopes and intercept, absolute | 1.77e-5 | 1e-4 |
| Training RMSE and R², absolute difference from reference | 7.57e-8 | 1e-5 |
| K-means label differences | 0 | 0 |
| K-means centers, absolute | 1.43e-6 | 1e-4 |
| K-means inertia, relative | 1.05e-7 | 1e-5 |

Treat the limits as regression checks for this dataset. Large offsets, rank deficiency, ties, empty clusters and iteration limits have separate tests. Input precision lost before GPU execution cannot be recovered. For raw GPU input, rebase coordinates before f32 conversion and reuse the origin at prediction time. [Dense collection workflows](SCALING.md) now handle common offsets automatically.

## PCA and global Moran’s I

The [benchmark](../../../autk-compute/test/algorithms/pca-spatial-benchmark.webgpu.ts) runs the built package on Chrome 159.0.8154.110, Apple Metal 3, Node 26.13.0. Times are medians of five calls after one warmup. Each call starts with a FeatureCollection and includes packing, GPU work and returning results to JavaScript.

| Rows | PCA ms | Moran’s I ms | Max absolute score error | Absolute Moran error |
| ---: | ---: | ---: | ---: | ---: |
| 1,024 | 8.0 | 5.5 | 4.72e−6 | 5.14e−9 |
| 16,384 | 12.7 | 11.0 | 4.67e−6 | 1.09e−8 |
| 65,536 | 28.1 | 26.3 | 3.82e−6 | 1.31e−8 |

PCA projects two synthetic attributes onto a single component. The CPU reference uses an analytical solution for the two-dimensional covariance matrix. The largest relative eigenvalue error was below 1.5e−7. The spatial fixture supplies a ring graph with two neighbors per site. The reference sums products around the ring directly. The timings include resolving IDs and uploading weights. Nearest-neighbor search and wider PCA models have different costs.

[GPU checks](../../../autk-compute/test/algorithms/pca-spatial.webgpu.ts) cover matrix orders from 1 through 128 on selected symmetric fixtures. Maximum absolute reconstruction and orthogonality errors were below 5.8e−6 and 3.0e−6 respectively. The checks also exercise a saved standardization → PCA → regression pipeline, row reordering, directed weights, ties and isolated sites.

## Permutation tests for global Moran

[Gallery study](../../../gallery/src/autk-compute/moran.html) · [WebGPU checks](../../../autk-compute/test/algorithms/moran.webgpu.ts) · [PySAL reference](../../../autk-compute/test/algorithms/moran-reference.py) · [GPU observations](moran-observations.json) · [Benchmark](../../../autk-compute/test/algorithms/moran-benchmark.webgpu.ts)

**Question.** Do neighboring Manhattan pickup cells have similar taxi fares or trip durations? The [2015 taxi sample](../../../gallery/public/data/manhattan-taxi-trips.csv) contains 15,000 trips. Keep positive fares and cells with at least ten such pickups. The grid starts at 74.02° W, 40.70° N with cells 0.005° wide and 0.004° high. Each retained cell contributes one average. Row-normalized weights give each neighbor equal weight. Isolates stay in the analysis with zero lag.

| Cell average | Adjacent cells share | Directed edges | Isolates | PySAL I | WebGPU I | Upper-tail p |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Fare | Edge | 580 | 2 | 0.720388565 | 0.720388472 | 0.001 |
| Fare | Edge or corner | 1,136 | 1 | 0.638554715 | 0.638554633 | 0.001 |
| Duration | Edge | 580 | 2 | 0.635793993 | 0.635793984 | 0.001 |
| Duration | Edge or corner | 1,136 | 1 | 0.532010690 | 0.532010794 | 0.001 |

**Independent checks.** Python rebuilds the cells and graph from the CSV. It uses `esda.Moran` for the observed statistic and `libpysal.weights.lag_spatial` with float64 arithmetic for the randomized statistics. A separate Python implementation reproduces the GPU assignments with seed 73. Both sides apply the [same upper-tail rule](REFERENCE.md#permutation-inference). The comparison does not use PySAL's default simulated p-value. The largest absolute observed difference was 1.03e−7. None of the 999 shuffles reached the observed statistic in any of the four cases. The reported 0.001 is the resolution floor. Interpretation depends on the grid, the trip sample and exchangeability of cell means with different numbers of trips.

**Small exact check.** For [four sites on a chain](ML-AND-EXTENSIBILITY.md#96-test-positive-spatial-autocorrelation), two of the 24 possible assignments reach the observed I of 0.4. The exact upper-tail probability is 0.08333. The GPU and Python both found 79 qualifying draws in 999 shuffles, giving a Monte Carlo p-value of 0.080. [Random stream tests](../../../autk-compute/test/workspace/stdlib/random/random.webgpu.ts) also check reproducible batches, permutations without replacement and position frequencies.

**Timings.** Chrome 159.0.8154.110, Apple Metal 3, Node 26.13.0. Median wall time in milliseconds over five runs after one warmup. Observations and weights start on the GPU. The timer includes the variance check, permutation generation, statistic calculation and final scalar reads. Graph preparation and plotting are excluded.

| Input | Observed only | 99 permutations | 999 permutations |
| --- | ---: | ---: | ---: |
| 175 Manhattan cells, fare, shared edges | 3.5 | 4.7 | 5.8 |
| 1,024 chain sites | 2.6 | 4.7 | 7.1 |
| 8,192 chain sites | 2.8 | 7.2 | 24.9 |
| 32,768 chain sites | 2.9 | 34.9 | 329.1 |

The synthetic chains alternate zeros and ones, so every neighbor has the opposite centered value and I equals −1. These are sparse graphs. Denser graphs require more work per shuffle. Each shuffle runs serially within one GPU thread. Batches have at most 512 columns and target at most 1,048,576 cells per temporary matrix, with a minimum of one column. At 32,768 sites this leaves only 32 concurrent shuffles per batch. The only intermediate readback is four bytes for the original variance. No full permutation matrix is copied back.

The [checked-in reference](../../../autk-compute/test/algorithms/moran-reference.json) allows browser tests to run without Python. To regenerate it in a separate environment, install `esda==2.10.0`, `libpysal==4.15.1` and `numpy==2.5.5` and run `python autk-compute/test/algorithms/moran-reference.py` from the repository root.

## Spatial indexing

[Benchmark](../../../autk-compute/test/workspace/stdlib/spatial/neighbors-benchmark.webgpu.ts) · [Correctness tests](../../../autk-compute/test/workspace/stdlib/spatial/spatial-index.webgpu.ts) · [Examples](WORKSPACE.md#ordering-and-spatial-search)

Each site queried its eight closest other sites. Measurements are median wall times in milliseconds over three runs after a warm-up, using Chrome 159.0.8154.110 on Apple Metal 3. Inputs already reside on the GPU. All timings include reading the result for comparison. Only the reuse column excludes index construction for an indexed query. The Manhattan sample uses unique endpoint IDs from the gallery road network and local coordinates in approximate meters.

| Input | Rows | Direct | Auto | Grid | BVH | Reused BVH | Index bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Uniform | 4,096 | 5.8 | 2.9 | 4.7 | 4.0 | 1.4 | 49,120 |
| Uniform | 16,384 | 15.1 | 7.2 | 6.6 | 7.1 | 3.2 | 196,576 |
| Uniform | 65,536 | 104.2 | 8.9 | 8.2 | 8.7 | 4.3 | 786,400 |
| Four tight clusters | 32,768 | 29.5 | 6.6 | 23.4 | 6.4 | 2.7 | 393,184 |
| All coincident | 32,768 | 29.5 | 4.6 | 3.2 | 4.5 | 0.5 | 393,184 |
| Manhattan | 4,606 | 2.2 | 2.2 | 3.8 | 4.4 | 1.0 | 83,928 |

All returned KNN indices matched direct GPU search, including ties. A radius of 0.006 on the 65,536-point unit square returned the same 483,594 directed edges with direct search (75.2 ms), automatic selection (6.1 ms) and a reused BVH (2.8 ms). Independent CPU checks use f32 rounding. In the outlier fixture, adding one to a squared distance near 10¹⁰ had no effect in f32. The lower row index then won the tie. A separate 3-4-5 triangle checks an exact radius boundary.

**Why use BVH by default?** Grid construction counts sites in uniform cells, computes cell offsets and scatters row IDs. The BVH option sorts finer Morton keys, which kept nearby sites together more effectively in the clustered sample. Both build bounds on the GPU and share the [node format](../../../autk-compute/src/workspace/stdlib/spatial/indexing/bvh/shaders/bvh.wgsl) and subtree skipping convention with raycasting. A fully coincident set has a direct tie shortcut. Partially overlapping boxes can still force a full scan.

The heuristic at the time of this review selected BVH for eligible 2D or 3D searches with at least 1,024 reference points and 2²⁷ query-reference pairs when the tree fits a storage binding. Direct and automatic searches use the same kernel for the two smallest samples. Separate timing runs vary, especially at small sizes. The [updated search policy](SCALING.md#choosing-a-neighbor-search) also considers wider vectors.

Index bytes count the resident permutation and padded tree nodes, excluding points, build scratch space and results. This is a layout calculation. KNN performs no intermediate readback. Radius search reads a four-byte edge count before allocating the exact output. Its storage grows with the number of matches.

## KNN and DBSCAN

[Benchmark](../../../autk-compute/test/algorithms/neighborhood-benchmark.webgpu.ts) · [Correctness tests](../../../autk-compute/test/algorithms/neighborhood.webgpu.ts) · [Examples](ML-AND-EXTENSIBILITY.md#neighbors-and-density)

Chrome 159.0.8154.110, Apple Metal 3, Node 26.13.0. Each time is the median wall time of five runs after one warmup, including the final readback. The inputs and fitted KNN models were already on the GPU. Prediction includes any index construction selected automatically on each call. DBSCAN includes radius graph construction.

| Training rows | Held-out queries | KNN regression (ms) | KNN classification (ms) | Regression RMSE | Classification accuracy |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 4,096 | 2,048 | 5.3 | 1.9 | 5.7413 | 99.12% |
| 16,384 | 8,192 | 16.2 | 16.6 | 2.8112 | 99.60% |

**Prediction quality.** With `k = 5`, the last two columns compare predictions to the synthetic targets `(x - 2*y) / 4` and `Number(x >= y)`. A seeded generator draws distinct integer coordinate pairs from 0 through 2,047, so the squared distances are exactly representable in f32. Training and query rows are disjoint.

**Implementation accuracy.** An independent exhaustive JavaScript search produced the same classifications for all queries. The largest absolute difference between the GPU and JavaScript regression predictions was 0.00003663 or less at both sizes. Neither KNN prediction required an intermediate readback.

| DBSCAN rows | Time (ms) | Clusters | Noise rows | Label mismatches |
| ---: | ---: | ---: | ---: | ---: |
| 4,112 | 3.6 | 4 | 16 | 0 |
| 16,448 | 9.0 | 16 | 64 | 0 |

With `eps = 1.5` and `minSamples = 5`, DBSCAN matched a JavaScript queue-based density expansion on separated 32 × 32 grids with isolated noise points. Radius search read four bytes to allocate the graph. These fixtures have few neighbors per point. A larger radius can increase graph storage quadratically.

## Shadows

**Why can roofs and facades disagree with rays?** A depth comparison uses a raster cell to represent a continuous surface. Near a silhouette, the stored depth may come from a neighboring surface. At grazing angles a small shift can change the sampled depth sharply. Bias reduces self-shadowing but can hide a nearby blocker. These measurements quantify disagreement on each mesh. Isolating the causes would require varying bias, resolution and sampling separately.

**How does this relate to the paper?** The forward method fits depth slices to the camera view and reuses a common projection plane. The inverse method analyzes visible flat ground. Neither observation establishes roof accuracy for a citywide grid. See [the two receiver domains and remaining validation](SHADOW-ACCRUAL-REPRODUCTION.md).

The [area test](../../../usecases/test/shadows/shadow-profiler-area.webgpu.ts) uses local Chicago and Manhattan PBFs, a 512 × 512 ground grid, 4096² depth maps and the app's 1 m bias. The previous ground sample always landed in the same column. The new deterministic sample chooses one point within each of 128 equal-sized index ranges per receiver class. At each instant, the [independent CPU triangle test](../../../usecases/test/shadows/reference-ray.ts) traces the same biased rays as the GPU. The GPU closest-hit status matched all 1,536 CPU classifications.

The table shows **depth disagreements out of 128** after both methods count surfaces facing away from the sun as shaded. The measurements cover two instants on June 21, 2024. The JSON includes raw false and missed shadows before that rule.

| City | UTC | Elevation | Ground | Roof | Facade | Prepare / first / repeat, ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Chicago | 11:30 | 11.5° | 0 | 1 | 2 | 28.4 / 13.7 / 10.0 |
| Chicago | 18:07:30 | 71.3° | 0 | 0 | 15 | 28.2 / 11.3 / 7.1 |
| Manhattan | 11:30 | 21.0° | 0 | 22 | 5 | 181.0 / 38.9 / 27.0 |
| Manhattan | 18:07:30 | 67.3° | 1 | 11 | 20 | 187.5 / 38.1 / 28.3 |

The instantaneous app reports agreed exactly with a reconstruction from raw masks, normals and triangle areas for both raster bands and all 1,281 Chicago and 8,727 Manhattan buildings. This validates aggregation. It **does not establish geometric accuracy**. At the worst sampled angle 17.2% of Manhattan roof points disagreed with rays. Counts by receiver class cannot be interpreted as citywide shaded area or building-level error. The same locations are reused across angles. The two cities include 866 and 1,371 buildings with estimated heights respectively. The mesh, missing geometry, bias, dates and clustering constrain interpretation.

At 18:07:30 UTC, preparing the BVH and querying 384 rays took 39.9 ms in Chicago and 742.2 ms in Manhattan. The CPU reference took 592 and 15,895 ms including repeated validation. The depth timings cover the entire scene. For the monthly 128² grid, removing surface receivers from the projection fit changed one Chicago morning cell and no cells in the other three cases.

Keep the current scientific defaults pending broader validation. For a decision about an individual building, cross-check its surfaces with rays. The next useful study would compare area-weighted daily totals and continuous runs across a range of heights, seasons and depth resolutions. The existing forward and inverse checks still cover small fixtures, including 2.90% inverse total error on one scene.

### Forward and inverse fixtures

The [forward tests](../../../usecases/test/shadows/shadow-profiler-forward.webgpu.ts) compared eight directions against conventional depth maps for six ground and roof samples. Gross and continuous results were within one sample of the baseline. Splitting the directions into three batches gave identical results to one batch. An opt-in area query produced both a 4 × 4 raster and two building records.

The [inverse tests](../../../usecases/test/shadows/shadow-profiler-inverse.webgpu.ts) reported 2.90% total error against the CPU ray reference on one fixture at three source levels. A separate saturation case flagged 89 traces at three levels and cleared at five. These results apply to the fixtures. Wider comparisons are required before promoting either method to the default.

## Urbane

The [score and impact test](../../../usecases/test/urbane/urbane-results.webgpu.ts) checked 1,025 rows twice, with all indicators and with one disabled. The independent weighted sum included inverted noise, shops, sky exposure and a CSV indicator. Maximum absolute error was 1.03e-7 against a 1e-6 limit. Input data and nonsequential identities survived.

In a three-building scene, an unchanged proposal gave zero change. Removing the blocking wall revealed the neighbor in 40 of 288 camera samples (13.89%) and 0.363% of rendered pixels. These metrics answer different questions. The [road exposure test](../../../usecases/test/urbane/urbane-sky-impact.webgpu.ts) measured −12.30 percentage points on both sides when a 40 m building grew to 100 m and +23.44 points when lowered to 1 m. An identical full baseline and local subset agreed. These are controlled geometry and scoring checks. They do not validate the policy weights or predict real-world sky exposure.

## Gallery

The [catalog](../../../gallery/catalog.ts) lists each example once, under its first module. Filters select the featured module. Search covers all listed modules. The 61 cards split into 9 DB, 17 Compute, 15 Map, 12 Plot and 8 UI examples. Existing example paths and IDs remain stable. The [browser test](../../../gallery/test/compute.webgpu.ts) checks the five sections, filtering, mixed-module search, initialization and source for all 17 Compute pages, and interactions in twelve NYC studies and a synthetic clinic network. The fare study compares held-out mean absolute error against a training-median baseline. The building selection and linked chart snippets now resolve session identity consistently with the running examples.

## Reproduction

Run from the repository root with a WebGPU-enabled Chrome installation. Rebuild before testing the public package. The long Manhattan comparison performs hundreds of CPU scans over 1.44 million triangles. Run performance measurements without competing builds or tests.

```sh
make verify
npm run validate:packages
node autk-compute/test/run-examples.mjs
node autk-compute/test/run-webgpu.mjs
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/analytics-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/pca-spatial.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/moran.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/moran-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/pca-spatial-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/workspace/stdlib/spatial/neighbors-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/neighborhood-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/classifier.webgpu.ts
node autk-compute/test/run-webgpu.mjs /gallery/test/compute.webgpu.ts
node autk-compute/test/run-webgpu.mjs /usecases/test/urbane/urbane-results.webgpu.ts
node autk-compute/test/run-webgpu.mjs /usecases/test/urbane/urbane-sky-impact.webgpu.ts
for query in '' '?morning' '?manhattan' '?manhattan&morning'; do
    node autk-compute/test/run-webgpu.mjs "/usecases/test/shadows/shadow-profiler-area.webgpu.ts$query"
done
for case in benchmark compute depth forward instant inverse; do
    node autk-compute/test/run-webgpu.mjs "/usecases/test/shadows/shadow-profiler-$case.webgpu.ts"
done
npm run test:browser -w usecases -- shadows
npm run test:browser -w usecases -- urbane
```
