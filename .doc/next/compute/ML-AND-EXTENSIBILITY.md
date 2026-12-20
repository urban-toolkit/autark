# Machine learning and analytical algorithms in Compute

[Release roadmap](../05-COMPUTE.md) · [Feature sets](GPGPU-FEATURE-SETS.md) · [Plot extension precedent](../../../autk-plot/REFERENCE.md#extending-autk-plot)

## Architectural decision

Support three audiences through one package. An app developer runs a named algorithm on a FeatureCollection. A researcher implements and registers a new algorithm. A GPU developer composes kernels with explicit control of intermediate data. Compute continues to depend only on Core among Autark packages.

| Layer | Role |
| --- | --- |
| Algorithms | Built-in and registered definitions, input validation, learned models, output metrics and provenance |
| Execution | ComputeGpgpu for numeric and geometric operations, ComputeRender for camera and directional measurements, ComputeRaycast for ray intersections |
| Runtime | Device, buffers, pipelines, resource ownership, batching, feature indexing, matrices and reductions |

Preserve existing public calls. Keep features and session identity at the application boundary. Intermediate arrays may stay on the GPU for an entire analysis. A model that survives the call must contain portable parameters and preprocessing metadata. A device buffer cannot serve as the saved model.

## Why the original design needs extension

The original per-feature shader dispatcher allocated input and output buffers, read back every result and destroyed the buffers at the end of each dispatch. Static groups and a parallel sum address grouped statistics. Iterative ML also needs dynamic memberships, repeated dispatches, reusable intermediate buffers and convergence checks. Matrix inputs alone do not provide matrix algebra.

For example, consider clustering buildings using height, footprint area, population, accessibility and sky exposure. The application decides whether to standardize the inputs. Upload the feature matrix once. Generate initial centers with an explicit seed, assign the nearest center per row, compute means by the new labels and check center displacement. Repeat until the tolerance or iteration limit is reached. Only small convergence values need to cross the device boundary during iteration. Recompute final assignments against the returned centers. Test constant dimensions, ties, empty clusters and nonconvergence.

Use standardization, descriptive statistics, K-means and linear regression as the four release pilots. Standardization exercises column reductions, zero variance and applying a stored transform to new rows. K-means exercises distances, dynamic membership, multiple passes, centroid updates and reusable predictions. Together they validate the extension surface before expanding the catalog.

## How the four pilots run on WebGPU

| Algorithm | Parallel work | Host responsibilities |
| --- | --- | --- |
| [Standardization](../../../autk-compute/src/algorithms/statistics.ts) | Shift, reduce column means, center, reduce squared residuals, scale each cell | Bind selected attributes, preserve learned means and scales |
| [Descriptive statistics](../../../autk-compute/src/algorithms/statistics.ts) | Parallel min, max, mean, population variance and standard deviation per column | Report row count and label summaries by attribute |
| [K-means](../../../autk-compute/src/algorithms/kmeans.ts) | Assign rows to nearest centers, compute means using GPU labels, retain empty centers, reduce displacement and inertia | Seed initial indices, schedule iterations and read one convergence scalar per iteration |
| [Linear regression](../../../autk-compute/src/algorithms/regression.ts) | Center and scale, project and update the residual matrix, reduce inner products, solve triangular equations, predict and score | Schedule sequential pivot dependencies, check rank and return fitted parameters |

The [workspace](../../../autk-compute/src/runtime/workspace.ts) combines 64-lane workgroup reductions with a second pass for large groups. Counts stay in u32. Numeric kernels use f32. Pivots and K-means iterations depend on prior results, while work across samples remains parallel. The current dynamic mean scans labels separately per cluster. Benchmark increasing cluster counts before recommending it for large k.

The [public examples](../../../autk-compute/REFERENCE.md#gpu-algorithms) show independent registration, a composite algorithm and model replay. Numeric stages in one workspace can share intermediate buffers. Prepared directional and ray scenes can transfer results directly to numerical kernels through `runGpu`. Explicit FeatureCollection exchange still crosses the host boundary.

## Extension contract

Follow Plot's example. Reserve built-in names, expose immutable definitions for inspection, validate registrations and allow unregistering custom definitions. Both kinds of algorithms must use the same public execution context. A third-party definition should need no private module imports. Treat registered JavaScript and WGSL as trusted code. Validation checks a contract and cannot certify a scientific method.

The engine should accept an algorithm name, collection, ordered attributes or named bindings, parameters and result fields. Return the enriched collection, metrics and optional portable model separately. Preserve geometry and top-level autkIds. Validate row counts, finite input, output shapes and model compatibility. External algorithms can compose maps, set operations, reductions, matrix operations and custom GPU dispatches. Keep intermediate work scoped to the request and release it after failure or cancellation.

A simple extension can combine accessibility, vegetation and pollution into a score. A more advanced extension can combine rendered visibility, standardization, dimensionality reduction and clustering. Explicit application orchestration still controls which data to analyze, how to combine modules and where to persist results.

## Model lifecycle

Distinguish executing an analysis, fitting model parameters, predicting on new rows and transforming new data. Training should record algorithm version, attribute order and learned parameters. Persist only portable data, validate it on import and apply the original parameters without refitting. Keep training and application data separate. Never infer comparability from row positions across datasets.

## Future catalog

| Family | Candidates | Evidence needed |
| --- | --- | --- |
| Statistics and preprocessing | Variance, covariance, correlation, normalization | Stable reductions and numerical error bounds |
| Clustering | DBSCAN and Gaussian mixtures | Neighborhood indexing, convergence, memory and CPU references |
| Regression | Ridge and logistic | Stable solvers, conditioning, intercept and regularization conventions |
| Classification | KNN and naive Bayes | Label encoding, ties and held-out prediction tests |
| Dimensionality reduction | PCA and random projection | Matrix factorization, explained variance and reproducible seeds |
| Spatial analysis | Moran's I, local Moran's I, Getis-Ord Gi*, KDE and IDW | Explicit spatial weights, CRS, units and edge cases |
| Rendering and time | Coverage, directional occlusion, accumulation, moving averages and continuous runs | Independent geometry references and explicit ordering |

A future PCA transform could produce multiple named columns and explained variance. Broader catalog work belongs to Group J.

## Verification on this branch

The [Chrome WebGPU tests](../../../autk-compute/test/analytics.webgpu.ts) exercise all four pilots. The following cases passed on Apple Metal 3.

- For 4,099 observations, regression recovered the coefficients of `y = 3 + 2x − 4z` within 0.0001. K-means assignments matched the nearest returned centers in a separate JavaScript calculation. The test also checks the inertia.
- For projected coordinates 10,000,000 and 10,000,001, the GPU keeps a rounded mean and a separate correction. The reported mean is 10,000,000.5 and population variance is 0.25. Saved standardization and regression models preserve the correction on replay. Values that already coincide after input conversion still require rebasing before upload.
- A registered extension passed standardized values directly to K-means in one workspace. An independent test passed ordered directional counts to descriptive statistics through a FeatureCollection.

Run `node autk-compute/test/run-webgpu.mjs /autk-compute/test/analytics.webgpu.ts` from the repository root with WebGPU enabled. These are correctness checks. They do not measure speedup.

## Release criteria

Use registry validation plus actual GPU execution tests. Compare against CPU reference data with documented tolerances, test corrupted models, multiple passes and independent extension registration. Check GPU limits, device loss and disposal. Separate cold setup, uploads, kernel time and readback in performance studies. CPU methods may remain preferable for small datasets or algorithms with unfavorable GPU access patterns.
