# How do the 16 algorithms compare with independent references?

[API](REFERENCE.md#built-in-algorithms) · [Runnable examples](EXAMPLES.md) · [Measurements](algorithm-observations.json) · [Reproduce](#reproduce)

The table records the initial release baseline. See the [follow-up measurements](SCALING.md) for the current iterative execution, batching and neighbor indexes.

We check numerical accuracy separately from throughput. The [accuracy suite](../../../autk-compute/test/algorithms/reference.webgpu.ts) uses independent Python results. The [performance suite](../../../autk-compute/test/algorithms/release-benchmark.webgpu.ts) times resident GPU operations on two sizes. The error column describes the accuracy fixtures. The three storage and transfer columns describe the 8,192-row timing fixture.

| Algorithm | Max absolute error | 1,024 rows ms | 8,192 rows ms | Peak KiB | Control bytes | Result bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `descriptive-statistics` | 8.85e-08 | 4.6 | 3.6 | 192.3 | 0 | 48 |
| `standardize` | 1.88e-07 | 2.5 | 2.7 | 192.3 | 0 | 65,536 |
| `linear-regression` | 5.02e-07 | 7.6 | 7.5 | 384.4 | 4 | 32,768 |
| `kmeans` | 0 | 18.2 | 47.5 | 160.8 | 152 | 32,768 |
| `pca` | 2.65e-07 | 3.8 | 3.9 | 192.3 | 0 | 65,536 |
| `knn-classification` | 0 | 4.9 | 5.2 | 416.0 | 0 | 32,768 |
| `knn-regression` | 1.91e-07 | 1.9 | 4.8 | 416.0 | 0 | 32,768 |
| `dbscan` | 0 | 3.5 | 3.9 | 540.3 | 4 | 32,768 |
| `moran-i` | 2.47e-08 | 3.8 | 3.6 | 288.0 | 4 | 4 |
| `min-max` | 4.08e-08 | 0.7 | 0.8 | 128.0 | 0 | 65,536 |
| `correlation-matrix` | 4.04e-09 | 2.7 | 2.7 | 192.3 | 0 | 16 |
| `kde` | 2.23e-08 | 0.3 | 0.6 | 96.0 | 0 | 32,768 |
| `ridge-regression` | 6.27e-07 | 7.2 | 7.7 | 384.4 | 4 | 32,768 |
| `logistic-regression` | 2.27e-06 | 126.5 | 126.0 | 288.1 | 60 | 32,768 |
| `shortest-path` | 0 | 2.6 | 2.9 | 288.0 | 20 | 65,536 |
| `multi-source-shortest-path` | 0 | 3.3 | 3.4 | 288.0 | 20 | 65,536 |

## How to read the accuracy column

The [Python generator](../../../autk-compute/test/algorithms/reference.py) creates 144 training observations and 24 separate queries from a seeded mixture. It rounds the inputs to binary fractions so f32 upload preserves them exactly. The browser loads the [same data and independent expected values](../../../autk-compute/test/algorithms/reference.json). For prediction checks it saves the fitted model as JSON and restores it before using the held-out rows. Errors measure implementation agreement. Generalization to new populations requires its own evaluation.

| Reference | Comparison |
| --- | --- |
| NumPy | Column minima, maxima, means, population variances and standard deviations. Pearson correlation on two nonconstant columns. |
| scikit-learn preprocessing | StandardScaler and MinMaxScaler on held-out queries. |
| scikit-learn regression | Ordinary least squares, ridge with alpha 4 and binary logistic probabilities with alpha 1, all including an unpenalized intercept. |
| scikit-learn neighbors | Five nearest neighbors with uniform weights, binary votes and regression. The distance cutoff is unambiguous. Gaussian KDE uses bandwidth 0.65 and probability densities. |
| scikit-learn PCA | Held-out projections after allowing an independent sign flip per axis. Maximum eigenvalue error was 1.53e−7. |
| scikit-learn clustering | Lloyd K-means uses identical initial training rows and three centers. The inertia difference was 4.14e−6. DBSCAN uses eps 0.45 and five samples. Both checks compare partitions by first member, preserving the noise label. Zero means exact agreement. |
| PySAL | Global Moran’s I with a row-normalized chain. See also [permutation inference on Manhattan taxi pickups](IMPLEMENTATION-REVIEW.md#permutation-tests-for-global-moran). |
| SciPy | Directed Dijkstra distances on a seven-vertex graph with an unreachable vertex, a cheaper indirect route and one or two sources. The browser also checks each predecessor against a hand-computed route. |

The browser requires exact agreement for discrete outputs and path costs on this integer graph. The default absolute tolerance is 1e−5, with 1e−6 for Moran and 1e−4 for inertia. [Additional cases](../../../autk-compute/test/algorithms/release.webgpu.ts) cover constant columns, collinear predictors, invalid targets, convergence failure, an equal-cost tie, a 67-vertex chain, model ownership, GPU replay and buffer release.

## What was timed?

Chrome 159.0.8154.110 on Apple Metal 3, Node 26.13.0. Each entry is the median wall time over five calls after one warmup. The timer covers `gpu.run` and reading every selected result. Model export, upload, graph construction, GeoJSON assembly and plotting are excluded. The two sizes use a regular two-dimensional grid. KNN predicts on training rows including self, KDE evaluates at its own samples, and regression includes fitting. The reference suite measures held-out prediction separately. DBSCAN uses a small radius of 1.5 grid spacings. Moran and paths use sparse binary trees. Long networks and dense neighborhoods behave differently.

- **Peak KiB** measures owned matrix storage including resident inputs and temporary matrices. Borrowed buffers are counted once. Staging buffers, browser memory, driver allocations and textures are excluded. Each repetition checks that live storage returns to its starting value after results are released.
- **Control bytes** are intermediate GPU-to-CPU reads for validation, allocation or convergence. **Result bytes** are the final reads, including predecessors for graph algorithms. Small transfers can still stall execution.
- **Scaling limits** include exact KDE's query-by-sample work, dense DBSCAN graphs and path relaxation on networks with many hops. Logistic training took 126 ms at 8,192 rows. Its iterative dispatch overhead warrants investigation before interactive retraining. These timings describe one device and fixture, with no cross-device speedup claim.

## Try the gallery

- [Pickup density](../../../gallery/src/autk-compute/density.html) evaluates a Gaussian KDE on a separate 100 m grid over projected Manhattan pickup locations.
- [Clinic access](../../../gallery/src/autk-compute/access.html) uses a synthetic network. Closing a bridge changes the shortest route from 12 to 18 minutes. A second clinic reduces it to four minutes.
- [Long rides](../../../gallery/src/autk-compute/long-trips.html) holds out 3,000 rides before fitting. Compare logistic probabilities and clipped ridge estimates with a constant baseline using an [external Brier score algorithm](../../../gallery/src/autk-compute/long-trips.ts). The systematic split does not test forecasting across dates.

## Reproduce

Run from the repository root with a WebGPU-enabled Chrome installation. Avoid concurrent workloads while measuring timings.

```sh
make build
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/reference.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/release.webgpu.ts
node autk-compute/test/run-webgpu.mjs /autk-compute/test/algorithms/release-benchmark.webgpu.ts
node autk-compute/test/run-webgpu.mjs /gallery/test/compute.webgpu.ts
node autk-compute/test/run-examples.mjs
```

The checked-in fixtures keep Python optional. To regenerate them, use a separate Python environment. The recorded run used Python 3.14 and the versions below.

```sh
python -m pip install numpy==2.5.5 scipy==1.18.1 scikit-learn==1.10.0 esda==2.10.0 libpysal==4.15.1
python autk-compute/test/algorithms/reference.py
python autk-compute/test/algorithms/moran-reference.py
```
