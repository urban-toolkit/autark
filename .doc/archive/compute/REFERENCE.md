# autk-compute API reference

[First calculation](../../next/05-COMPUTE.md) · [All runnable examples](EXAMPLES.md) · [Public exports](../../../autk-compute/src/index.ts)

[Algorithms](#gpu-algorithms) · [Fields](#geometry-time-series-and-images) · [Models](#train-and-restore-a-pipeline) · [Workspace](#keeping-intermediate-results-on-the-gpu) · [GPGPU](#gpgpu-scopes) · [Rendering](#render-geometry-and-map-agreement) · [Depth](#directional-measurements) · [Surfaces](#camera-pixels-and-gpu-composition) · [Rays](#raycasting) · [Limits](#current-limits)

## API summary

The engine delegates the GPU operations to the standalone implementations. The [signature tests](../../../autk-compute/test/engine.test.ts) check that their options and return types stay aligned.

| Engine method | Standalone equivalent | Use | Result and ownership |
| --- | --- | --- | --- |
| `listAlgorithms()` | `listAlgorithms()` | Discover built-in and custom algorithms without a GPU | Fresh array of frozen definitions in registration order |
| `run(params)` | Engine only | Run a built-in or registered algorithm | Collection, metrics and optional statistics or model |
| `fit(params)` | Engine only | Train a reusable algorithm | A portable `ComputeModel` |
| `pipeline(steps)` | `new ComputePipeline(steps)` | Train an ordered sequence of algorithms | Call `fit` to get a portable `ComputePipelineModel` |
| `gpgpuPipeline(params)` | `new ComputeGpgpu().run` | Execute feature, set, group or collection WGSL | Collection with values in `properties.compute` |
| `renderPipeline(params)` | `new ComputeRender().run` | Aggregate visibility or request camera pixels | Viewpoint collection with `properties.compute.render` or typed arrays for selected channels |
| `raycastPipeline(params)` | `new ComputeRaycast().prepare` then `scene.run` and `scene.dispose` | Trace one batch of rays | A `RaycastResult` that remains usable after automatic cleanup |
| `prepareRender(input)` | `new ComputeRender().prepare` | Reuse geometry for directional depth queries | A `PreparedScene` with `run` and `runGpu` |
| `prepareRender({ mode: 'pixels', ... })` | `new ComputeRender().prepare` | Reuse geometry across camera passes | A `PreparedPixelRender` with `run` and `runGpu` |
| `prepareRaycast(input)` | `new ComputeRaycast().prepare` | Reuse a spatial index for multiple queries | A `PreparedRayScene` with `run`, `runGpu` and `scatter` |
| `workspace(callback, signal?)` | `GpuWorkspace.run` | Compose kernels and scene queries on the GPU | The callback result. Matrix handles expire when the callback ends |
| `reduceRuns(masks, order, signal?)` | `new ComputeGpgpu().reduceRuns` | Scan ordered byte masks, with −1 marking a break | Per-row `count` and `longestRun` arrays |

Use `try … finally` and `await scene.dispose()` for scenes you prepare. Closing a workspace releases its matrices and leaves a prepared scene available for future queries. Rebuild scenes after device loss or a change to their geometry. Use an `AbortSignal` to stop further work. Check the result against your application revision before updating a view.

## GPU algorithms

[Examples and registration](ML-AND-EXTENSIBILITY.md) · [Registry](../../../autk-compute/src/algorithms/registry.ts)

### Built-in algorithms

| Algorithm | Parameters and outputs |
| --- | --- |
| `standardize` | Population z-scores. Constant columns use scale 1. Defaults to a field per path suffixed with `_z`. The model stores means and scales. |
| `descriptive-statistics` | Returns `statistics[path]` containing count, min, max, mean, population variance and standard deviation. Leaves input rows unannotated. |
| `kmeans` | Squared Euclidean distance. Defaults to k = 2, seed = 42, maxIterations = 100 and tolerance = 0.0001 for maximum center movement. Samples initial row indices without replacement, resolves ties to the first center and retains empty centers. Returns zero-based labels and inertia, iterations and convergence metrics. Each center moves by the mean offset of its assigned observations. Portable centroids use the original units. Collection input benefits from automatic local coordinates. Direct GPU inputs use f32. |
| `linear-regression` | Ordinary least squares with an intercept and required numeric `target` during fitting. Needs more rows than predictors. Uses centered, scaled modified Gram–Schmidt projections and a triangular solve. Rejects degenerate columns at a normalized residual mean square of 1e−10 or below. Returns predictions, training RMSE and R². Constant targets score 1 for zero residual and 0 otherwise. |
| `pca` | Centered sample covariance, with at least two observations. `parameters.components` defaults to the smaller of 2 and the input width. Output names start at `pc1`. The model holds `mean`, `components` (one row per attribute, one column per retained axis), `explainedVariance` and `explainedVarianceRatio`. Constant data yield zero shares. |
| `moran-i` | One attribute and `weights`. Returns `metrics.moranI` for the entire collection. Set `parameters.permutations` to get `metrics.pValue` as well. Constant values are rejected. See [weight choices](#spatial-weights) and [permutation inference](#permutation-inference). |
| `knn-regression` | Mean of the nearest k numeric targets with equal weight. |
| `knn-classification` | Most frequent numeric class among the nearest k targets. Tied votes choose the lowest class ID. Encode categories as distinct f32 values. |
| `dbscan` | Density clusters using Euclidean distance. Defaults to `eps: 0.5` and `minSamples: 5`. Each point counts itself and all rows at distance ≤ eps. Only core points connect clusters. Labels start at zero in order of first core row. Border points take the lowest adjacent core label. Noise receives −1. Use `run`. |
| `min-max` | One field per attribute suffixed with `_scaled`. Learns column minima and maxima. Transforms with `(x − min) / (max − min)` and uses denominator 1 for constant columns. Predictions can leave [0, 1]. |
| `correlation-matrix` | Pearson coefficients in `result.matrices!.correlation`. Input order determines both axes. Requires at least two observations. Entries involving constant columns are undefined and encoded as zero. Use `run`. |
| `kde` | Isotropic Gaussian probability density. `bandwidth` defaults to 1 in feature units. `run` includes each observation itself. Fit once to evaluate a different grid. Saved models contain the training observations. |
| `ridge-regression` | One numeric target, unpenalized intercept and a positive `alpha` (default 1). Uses the same prediction, serialization and fit metrics as linear regression. |
| `logistic-regression` | Fit with both numeric classes 0 and 1. Predict class 1 above a probability of 0.5. Specify `parameters.output: 'probability'` for the probability of class 1. See [training](#regression-and-density). |
| `shortest-path` | Minimum directed travel cost from exactly one marked vertex. Returns `distance` per row and a predecessor matrix. Use `run`. |
| `multi-source-shortest-path` | Same result from the closest of one or more marked sources. See [routing](#graph-costs-and-routes). |

[Examples 97–104](ML-AND-EXTENSIBILITY.md#scaling-density-and-prediction) · [Benchmarks for all 16 algorithms](ALGORITHM-VALIDATION.md)

[Examples 88–92](ML-AND-EXTENSIBILITY.md#neighbors-and-density) · [Benchmark results](IMPLEMENTATION-REVIEW.md#knn-and-dbscan)

**How does KNN learn?** Use `fit` with one numeric `target` and `parameters: { k: 5 }`. Five is the default. Choose an integer from one through the training row count. Both models store all training `samples` in row-major order and all `targets`. A saved model contains these data. A resident model keeps independent GPU copies. Prediction uses exact Euclidean KNN with automatic strategy selection on each call. Equal distances favor the earlier training row. Calling `run` predicts on the training rows themselves, including self. Use separate queries for evaluation.

**What counts as distance?** All three methods use the supplied numeric attributes in their current units. Use projected coordinates in meters for a metric radius. Consider a `standardize` pipeline stage before KNN when scales differ. DBSCAN builds the full sparse radius graph. A large radius can produce quadratic storage and exceed the device limit. Running DBSCAN independently on tiles can change cluster membership.


See [precision and batching](SCALING.md) for the collection paths that support automatic local coordinates and `batchSize`. Pass prediction options as `model.predict(collection, { batchSize, signal })`. The existing `model.predict(collection, signal)` also works.

`engine.run` takes a nonempty FeatureCollection. Attribute paths are relative to `properties`. Numeric inputs must be finite after f32 conversion. Compute uses Core to assign missing session IDs and preserves input order. Each feature receiving results needs an object-valued `properties.compute` if that property already exists.

### Regression and density

Ridge minimizes the sum of squared residuals plus `alpha` times the squared slope norm. It appends a scaled identity matrix to the centered predictors. Regularization permits collinear and wide inputs. The solver still checks for poorly conditioned pivots. The design matrix requires storage proportional to `(rows + columns) × columns`.

Binary logistic regression minimizes summed log loss plus `alpha / 2` times the squared slope norm. The intercept is unpenalized. Training uses accelerated gradient descent, restarting momentum every 32 steps. Default `alpha` is 1. A small class check reads three scalars. Every ten iterations and at the limit, a scalar checks the maximum absolute gradient of the objective divided by sample count. The default `tolerance` is 0.000001. Failure to converge within `maxIterations` (default 300) throws. Scale predictors using a fitted pipeline. `model.data.mean` holds the training means. The last entry of `coefficients` is the intercept for centered predictors. Evaluate classification on held-out observations.

KDE averages normalized Gaussian kernels in the supplied Euclidean coordinates. With d attributes and bandwidth h, each kernel has scale `(2π)^(−d/2) / h^d`. Density is measured in inverse units to the power d. Use projected coordinates for a spatial grid. Exact evaluation scans all samples per query without building a pairwise distance matrix. Batch large grids using the same model. Density near the boundary can extend outside the grid.

### Graph costs and routes

One feature represents each vertex. Supply a 0/1 source flag via `attributes: ['source']`. Set `weights: { neighbors }` with a map from each session `autkId` to an array of destination IDs (unit cost) or `{ id, weight }` objects. Include empty adjacency lists for sinks. Both path methods default to raw positive costs. List both directions for an undirected edge. For travel *to* facilities on a directed network, reverse edges before starting at the facilities.

`properties.compute.distance` is zero at sources and −1 at unreachable vertices. `result.matrices!.predecessor.data` uses zero-based input row indices. A source points to itself. An unreachable vertex has sentinel `n`, the number of rows. Equal-cost paths select the lowest predecessor row. Follow indices backward and reverse the sequence to get the forward route. See [examples 102 and 103](ML-AND-EXTENSIBILITY.md#shortest-paths).

On the GPU, create the graph with `gpu.spatialWeights({ collection, neighbors, normalization: 'none' })` to keep costs intact. `gpu.shortestPaths(flags, graph)` returns the distance and predecessor matrices. Use `{ single: true }` as the third argument to require one source. The method validates costs and flags, relaxes directed edges in parallel and checks convergence in batches of eight passes. At most n − 1 passes are needed. Long chains can be expensive. Use costs whose increments are distinguishable in f32.

### Spatial weights

[Examples 80–82](ML-AND-EXTENSIBILITY.md#80-measure-global-spatial-autocorrelation) · [Implementation](../../../autk-compute/src/workspace/stdlib/spatial/weights.ts)

For `engine.run`, pass `weights: { k }` for the k nearest other Point features in projected XY coordinates. Distances are Euclidean, with ties broken by collection order. Choose one common projected coordinate system before running the analysis. Search uses the same [automatic strategy selection](#numerical-primitives) as `gpu.nearestNeighbors`.

Alternatively pass `weights: { neighbors }` for any geometry. Use a map from each `autkId` to an array of other IDs or `{ id, weight }` entries with positive weights. Links are directed. Include isolated sites with an empty array. Self-links, duplicate links, unknown IDs and graphs without edges are rejected. Rows are normalized by default for spatial statistics. Path algorithms preserve raw costs. Set `normalization: 'none'` to retain raw weights.

For centered observations z, global Moran’s I is `(n / sum(W)) * (zᵀ W z) / (zᵀ z)`. Isolated sites contribute zero lag and remain in n. The calculation reads one variance scalar for validation. In a workspace, the statistic remains a one-cell matrix in `metrics.moranI`. The host API returns a number. With no parameters, the algorithm returns just the global statistic.

### Permutation inference

[Examples 93–96](ML-AND-EXTENSIBILITY.md#random-samples-and-spatial-inference) · [PySAL validation and timings](IMPLEMENTATION-REVIEW.md#permutation-tests-for-global-moran)

Set `parameters: { permutations: 999, seed: 73, alternative: 'greater' }` on `moran-i` to test positive autocorrelation. This adds `metrics.pValue`, `expected`, `seed` and `permutations`. Like `moranI`, the p-value is a GPU scalar inside a workspace and a number on the host. Zero permutations (the default) skip inference. The maximum is 16,777,215 so the adjusted count is exact in f32.

Choose the alternative before looking at the results. The default `greater` counts high values, `less` counts low values and `two-sided` compares absolute distances from the randomization expectation `-1 / (n - 1)`. Use a fixed graph with no self-links. Each shuffle assigns all observations without replacement to the same sites. Successive shuffles may repeat. The null assumes observations are exchangeable across sites.

The Monte Carlo p-value is `(1 + extreme) / (1 + permutations)`. Ties count as extreme. Scores within `1e-6 * max(1, abs(observed score))` below the threshold count as ties to accommodate f32 arithmetic. The method batches shuffles on the GPU. It reads four bytes for the original variance check, independent of permutation count. It does not compute local indicators.

### Writing and composing algorithms

| Definition field | Contract |
| --- | --- |
| `name` and `version` | Unique name in the module registry. Version defaults to 1. Increment it when a saved model would be incompatible. |
| `inputs` | Omit for a dense matrix of arbitrary width. An array declares column names. A schema declares structured fields. Named attribute bindings must match the declared names exactly. Positional bindings follow declaration order. |
| `supportsFit` | Set to `false` for a run-only definition that labels rows without learning a model. Summary definitions with width zero are also ineligible for fitting. |
| `translation` | Opt into dense local coordinates when translating input columns preserves the calculation. List `fields` containing learned input rows, such as `['centroids']`. An optional `response` names a scalar target field or the last column of a shared field. For linear models `slopes` names the coefficients used to restore `intercept`. |
| `independentPredictions` | Use `true` only for dense predictions that depend on their own row and the learned state. A function of the parameters can instead declare the width of additional per-row storage, such as k for KNN. |
| `fitSummary` | Use `'statistics'` for a population summary or supply a function that returns model matrices from `(gpu, summary)`. The function must produce the same model as training on the entire input. |
| `requiresTarget` and `targetWidth` | Require a target for training and declare its width, one by default. A host target is a path or ordered list of paths. A workspace target is an f32 matrix with one row per observation. |
| `outputWidth` and `defaultColumns` | A positive column count, `'input'` for the input width or 0 for summaries. A function of input width and parameters can compute the output width, as in PCA. Supply default output names or set `resultField` or `outputColumns` at the call site. |
| `execute(ctx)` | Receives the whole batch, a workspace, parameters and optional spatial weights, target, learned state and signal. Honor `ctx.requested` to skip unused output, model and metric work. |
| `defaultWeightNormalization` | Collection calls can default to `row` or `none`. An explicit normalization at the call site takes precedence. GPU calls use the supplied graph as-is. |
| `validateParameters` and `validateModel` | Optional callbacks that reject incompatible configuration or learned state. Model validation receives data, input width and parameters. |

Use `checkAlgorithm` to check a declaration. `registerAlgorithm` also checks it and reserves the name. `registeredAlgorithm(name)` returns a definition or `undefined`. `hasRegisteredAlgorithm` checks membership. `unregisterAlgorithm` removes custom names. Built-in names are reserved. Registrations are shared across engines importing the same module. Run only trusted JavaScript and WGSL.

### Geometry, time series and images

[Field examples](FIELDS.md) · [Packing and validation](../../../autk-compute/src/workspace/stdlib/data/feature-fields.ts)

Declare `inputs` on a registered algorithm or `gpgpuPipeline({ collection, inputs, execute })`. A field defaults to a property with the same name. A geometry field defaults to the feature geometry. Use `attributes: { location: 'geometry', photo: 'sensor.pixels' }` to override both paths. Bind a derived geometry through `'compute.moved'`.

| Field declaration | Host value per feature |
| --- | --- |
| `{ type: 'scalar' }` | One finite number |
| `{ type: 'vector', length: 3 }` | Three numbers |
| `{ type: 'matrix', rows: 2, cols: 3 }` | Two rows of three numbers. Set `rows: 'auto'` for variable row counts. |
| `{ type: 'image', height: 2, width: 3 }` | Two rows of three grayscale values. Add `channels: 3` for three numbers per pixel in H × W × C order. |
| `{ type: 'tensor', shape: [2, 3, 4] }` | Nested numeric arrays of the declared dimensions |
| `{ type: 'sequence', shape: [2] }` | Any number of two-element vectors. Omit `shape` for scalar items. |
| `{ type: 'timeseries', length: 24 }` | 24 readings in time order. Omit `length` for variable duration. Set `channels: 2` for pairs per sample. |
| `{ type: 'timeseries', irregular: true }` | Samples of the form `[time, value]` or `[time, v1, v2, ...]` with explicit channels. Times must increase strictly after f32 conversion. |
| `{ type: 'geometry' }` | A GeoJSON geometry or null. Collections, rings and 2D or 3D coordinates retain their structure. |

Dense fields use an f32 `data` matrix with one flattened row per observation, last dimension varying fastest. A typed array may supply a dense field. Variable fields pack one item per row. Their u32 `offsets` contain one extra entry. The range `[offsets[i], offsets[i + 1])` identifies feature i. All-empty inputs have one unused physical row. A geometry field carries `points`, `topology` and `count`. Host packing checks shape and finiteness. For custom GPU output, offset contents, topology and timestamp order are checked when downloaded.

### Choosing an output

| Returned by the callback | Host view | GPU view |
| --- | --- | --- |
| `output` | Named scalar columns under each feature's `properties.compute` | One dense matrix with the input row count |
| `outputs` | Named structured values under `properties.compute`. Algorithms also return `result.outputs[name]` in feature order. Derived geometry preserves the source geometry. | Named fields that another stage can consume |
| `matrices` | Independent `{ rows, cols, kind, data }` results, such as a covariance matrix | Matrices with arbitrary positive dimensions |
| `statistics`, `metrics`, `model` | Column summaries, diagnostics and a portable model when available | Device summaries and optional metric and model buffers |

The structured GPGPU callback returns `{ outputs }`. The algorithm contract also supports the other result forms. A one-off host GPGPU call returns the collection directly. An algorithm call wraps it in `result.collection`.

## Models

### Model parameters and learned state

Configuration accepts finite numbers, strings, booleans, nulls, arrays and nested records. The engine copies and freezes parameters. Narrow their types before arithmetic. Numeric models store named arrays of finite numbers by default. Choose `modelFormat: 'structured'` for JSON state such as category labels, trees and shaped weights.

| Value | Descriptor |
| --- | --- |
| Matrix | `{ type: 'matrix', rows: 1, cols: 2, kind: 'f32', data: [1, 2] }` |
| Tensor | `{ type: 'tensor', shape: [1, 2, 2], data: [1, 2, 3, 4] }` |

Use plain arrays with exactly the product of the positive dimensions. The default kind is `f32`. `u32` requires unsigned 32-bit integers. Structured models reserve `type: 'matrix'` and `type: 'tensor'` for these descriptors. Sparse arrays, cycles, typed arrays, functions and nonfinite numbers are rejected in portable data.

GPU handles may appear at the top level of a returned model. Structured export preserves matrix dimensions and kind. On portable replay, `ctx.fitted` contains the saved values and `ctx.gpuFitted` supplies uploaded top-level matrices and tensors. The tensor's final dimension determines the matrix width. Local `gpu.fit` keeps weights in `model.data` on the device and structured metadata in `model.state`. Host validation of device-only weights happens on portable export or import.

### Train and restore a pipeline

[Model examples](MODELS.md) · [Pipeline implementation](../../../autk-compute/src/algorithms/pipeline.ts)

- `engine.fit(params)` returns a `ComputeModel`. Read learned values through `model.data`. `engine.pipeline(steps).fit(params)` returns a `ComputePipelineModel` containing each stage's version, input bindings, parameters, learned values and output names.
- Every stage must produce a model. Only the final step can require a target. A dense step consumes the preceding primary f32 output in column order. Structured steps require matching field names and shapes. Independent matrices can be retrieved with `predictResult`.
- `predict` and `transform` annotate a collection. `predictResult` also returns structured results. `predictGpu(gpu, input)` accepts a workspace matrix or matching GPU fields, uploads portable weights as needed and keeps results in the workspace.
- Save with `JSON.stringify(model)`. Pass parsed JSON to `ComputeModel.fromJSON` or `ComputePipelineModel.fromJSON`. Register compatible versions of custom algorithms before loading. The snapshot stores data, so the application supplies the code.

## GPU workspace

### Keeping intermediate results on the GPU

[Workspace examples](WORKSPACE.md) · [Transfer measurements](IMPLEMENTATION-REVIEW.md#composition-and-transfer-costs)

| Workspace call | What to expect |
| --- | --- |
| `memory.liveBytes`, `memory.peakBytes` | Live and peak bytes owned by workspace matrices, including nested scopes. Excludes staging buffers, textures and driver allocations. |
| `upload(data, cols)`, `uploadFields(collection, schema, attributes?)` | Row-major f32 or u32 handles owned by this workspace |
| `gpgpuPipeline(params)` | Ordinary WGSL returns `output`, `columns` and row identities in `collection`. Structured programs return `outputs`. Use `fields` in place of a collection to consume resident fields. |
| `renderPipeline(params)` | With `output` and a camera matrix, one GPU matrix per requested channel. With `aggregation`, dense f32 `output`, viewpoint `collection`, `columns` and `sampleCounts`. Object coverage adds `visiblePixels` and `coverage`. |
| `run({ algorithm, input, … })` | Use `inputs` instead of `input` for named fields. Request `model: true` or `metrics: true` explicitly. Summary means have one value per column. |
| `fit(params)` | Workspace-local model with `predict`, `transform` and `predictResult`. Use the last method for named results. |
| `map`, `transpose`, `multiply` | Numerical kernels. A map body sees `i`, `row`, `col` and arrays `x0`, `x1` and so on. |
| `reduce` | Combine rows per column, optionally using member indices or dynamic labels. Labels are zero-based and must be below the group count. |
| `zeros`, `scatter` | Allocate cleared storage or update u32 destinations atomically. Size destinations for every possible index. |
| `dispatch`, `pass` | Full WGSL with an allocated output, or existing group-zero bindings and a named entry point |
| `batchRows(cols, maximum?)` | Suggested batch length for a dense matrix, respecting the device binding limit. |
| `summarize(input)`, `summarizeBatches(chunks, cols)` | Resident bounds, mean, population variance and standard deviation, plus a row count. Chunks can be a synchronous or asynchronous iterable of nonempty row-major `Float32Array` values. |
| `sequence(inputs, execute)` | Group numerical passes, borrow the listed inputs and keep the returned matrix. Await the callback before releasing inputs. |
| `iterate(initial, options)` | Repeatedly apply a pure `step(gpu, current)` with optional extra `inputs`. Specify `maxIterations` and `tolerance` for maximum Euclidean row displacement. `checkEvery` defaults to four. Returns `value`, `iterations` and `converged`. |
| `read`, `readFields`, `readbacks` | Download a matrix or selected fields. A mean row can return a `Float64Array` to preserve precision. The counters report successful workspace reads and bytes, including nested calls. |
| `release` | Free an owned intermediate early. Borrowed inputs belong to the caller. Remaining allocations expire on callback exit, including failures. |

### Numerical primitives

[Examples 73–77](WORKSPACE.md#how-do-i-reuse-the-building-blocks-of-native-algorithms) · [External classifier](../../../autk-compute/test/algorithms/classifier.webgpu.ts)

For both random operations, `seed` and `stream` are unsigned 32-bit integers defaulting to zero. Column j uses stream `stream + j`. Repeating the same call replays its sequence. Advance `stream` by the number of columns to continue in another batch. The GPU uses PCG3D for each draw and inside-out Fisher–Yates with rejection sampling for permutations. Each permutation runs sequentially within a thread. Different columns run in parallel.

Matrices are row-major. Use finite f32 observations and zero-based u32 indices. Results stay on the GPU. For variable-length output, `compact` and `radiusNeighbors` each read one four-byte count to allocate the result. Pass handles from the same workspace. The caller keeps ownership of the inputs.

| Workspace call | Result |
| --- | --- |
| `random(rows, { seed, cols, stream }?)` | Uniform f32 samples in [0, 1) at 24-bit resolution. One column by default. |
| `permutation(rows, { seed, count, stream }?)` | One u32 permutation of row IDs per column, with one column by default. Use `gather` with a single column to shuffle a matrix. |
| `correlation(x)` | Pearson matrix in attribute order. Constant columns receive zero entries. |
| `kernelDensity(queries, samples, bandwidth?)` | Gaussian density per query, bandwidth 1 by default. |
| `shortestPaths(flags, graph, options?)` | Distance and predecessor per vertex. Use a graph with raw positive costs. |
| `covariance(x, options?)` | Sample covariance between input columns. Use `sample: false` for population covariance. Set `centered: true` for already centered rows. |
| `symmetricEigen(matrix)` | Eigenvalues descending in `values` and orthonormal columns in `vectors`. Uses the upper triangle of a square f32 matrix with up to 128 columns. |
| `spatialWeights({ collection, k })`, `spatialWeights({ collection, neighbors })` | Reusable sparse weights in collection order. Pass `{ points, k }` to search a GPU matrix directly using all columns as coordinates. |
| `spatialLag(x, weights)` | Compute W X independently for each attribute. Reuse the same weights with `gpu.run({ algorithm: 'moran-i', input, weights })`. Keep the original row order. |
| `moments(x)` | Centered observations and one row each for `mean`, population `variance` and `standardDeviation`. |
| `center(x, mean, offset?)`, `uncenter(x, mean, offset?)` | Subtract or restore column means. The optional offset selects the first mean column, starting at zero. |
| `topK(x, { k, order })` | The first k column indices per row, sorted by value. Default `'desc'` selects the largest. Use `'asc'` for the smallest. |
| `scan(x, { exclusive }?)` | Prefix sums of a column vector. Set `exclusive: true` to start with zero and exclude the current row. Unsigned sums wrap at 2³². |
| `histogram(keys, bins)` | Count u32 categories from zero to `bins - 1`. Ignore larger keys. |
| `sort(x, options?)`, `argsort(x, options?)` | Stable row sort or permutation of row indices. Defaults to `{ column: 0, order: 'asc' }`. Also accepts `'desc'`. |
| `compact(x, mask)` | Rows with nonzero u32 flags in original order, or `null` for an empty selection. |
| `spatialIndex(points, options?)` | Reusable exact index for a dense f32 point matrix of any positive width. |
| `radiusNeighbors(x, { reference, radius, strategy })` | All neighbors within the inclusive radius. Returns u32 `offsets` and unordered `indices`, with `indices: null` if the whole graph is empty. |
| `degree(graph)` | Count outgoing entries per row, including repeats. Returns a u32 column. |
| `neighborReduce(values, graph, op, options?)` | Reduce each f32 column over each neighborhood with `sum`, `mean`, `min`, `max` or `mode`. Pass `mask` to include only source rows with nonzero u32 flags. Empty neighborhoods return `options.empty` or zero. Pass `weights` with one f32 value per edge for a weighted sum or mean. Masks exclude both the value and its weight. A zero denominator returns `empty`. Mode ties favor lower values. Voting uses up to k² comparisons per row and favors small k. |
| `connectedComponents(graph, { mask }?)` | Weak components on a single set of vertices. A nonzero u32 mask selects vertices and excludes all edges touching unselected ones. Returns contiguous f32 labels in first-row order and −1 for excluded vertices. Supports up to 2²⁴ rows. |
| `nearestNeighbors(x, { reference, k, strategy })` | One row of k reference indices per query, closest first. Defaults to one neighbor. Omitting `reference` searches `x` and excludes each row itself. An explicit reference includes every candidate. |
| `squaredDistances(x, reference, indices?)` | Squared Euclidean distances with the shape of the index matrix. Without indices, compare corresponding rows. Out-of-range indices yield the largest finite f32. |
| `gather(x, indices, axis?)` | Default `'rows'` copies one complete row per index in flattened order. With `'columns'`, select within each row and keep the index matrix shape. Invalid indices yield zeros. |
| `leastSquares(x, y, { center, alpha }?)` | Set `alpha` above zero to penalize slopes. The default is 0. Solve X B ≈ Y for one or more targets. B has one row per predictor and one column per target. Check the scalar u32 `rankDeficient` before using `coefficients`. With `center: true`, also return `intercept` and one `mean` row in predictor then response order. |

PCA uses the [symmetric eigensolver](../../../autk-compute/src/workspace/stdlib/linear-algebra/shaders/symmetric-eigen.wgsl) with up to 20 parallel Jacobi sweeps. Each axis is oriented so its largest absolute loading is positive. Equal eigenvalues allow different orthonormal bases. Very small components can be sensitive to f32 rounding. PCA centers values but preserves their units. Use a `standardize` stage to scale them.

[Ordering and search examples](WORKSPACE.md#ordering-and-spatial-search) · [Search measurements](IMPLEMENTATION-REVIEW.md#spatial-indexing)

**What is a graph?** Pass the matrix returned by `nearestNeighbors` or the sparse `{ offsets, indices }` returned by `radiusNeighbors`. For components, query rows and neighbor IDs must refer to the same vertices in the same order. For reductions, IDs refer to rows of `values`. Entries outside the source range are skipped.

**Which search should I use?** Use `nearestNeighbors` for a fixed number of neighbors and `radiusNeighbors` for a fixed distance. Both omit the query's own row unless you provide `reference`. Indices always refer to the original reference order. Choose k between one and the number of eligible candidates. Ties favor lower indices. Read radius row `i` with `indices.slice(offsets[i], offsets[i+1])` after downloading both arrays. Use projected coordinates for distances in meters. Rebase large coordinates before f32 conversion and keep squared distances within the finite f32 range. Distances that differ in double precision may tie in f32.

**When should I prepare an index?** Use `const index = await gpu.spatialIndex(points)` for repeated searches. Call `index.nearestNeighbors({ k })` or `index.radiusNeighbors({ radius })`. Pass `queries` to either method to search from a separate matrix and include every candidate. Keep the original points alive and unchanged. Rebuild after edits. Call `index.release()` to release storage early or let the workspace clean up.

**How does automatic selection work?** A one-off search defaults to `strategy: 'auto'`. Eligible searches in one to eight dimensions use a bounding volume hierarchy (BVH) above [measured thresholds](SCALING.md#choosing-a-neighbor-search). Other jobs use direct comparisons. Optional overrides are `'brute-force'`, `'grid'` and `'bvh'`. An explicit index accepts `'auto'`, `'grid'` or `'bvh'`. Both indexed strategies prune boxes using the original f32 coordinates. KNN requires storage proportional to the number of queries times k plus linear index storage. A dense radius graph can grow quadratically and exceed device limits. Split external queries into smaller batches when necessary.

The solver uses scaled modified Gram–Schmidt. It requires at least as many observations as predictors, plus one when centering. A normalized residual mean square at or below 1e−10 flags a degenerate pivot. The primitive leaves the flag on the GPU. The registered linear regression reads it and rejects a deficient fit.

## GPGPU scopes

[Examples 07–18](GPGPU-FEATURE-SETS.md) · [Member bindings](../../../autk-compute/src/pipelines/gpgpu/feature-sets.ts)

- `group` uses a direct property key with string or finite numeric values in first-seen order. `collection` forms one group for nonempty input. Both return new null-geometry features with fresh IDs and `properties.sourceAutkIds`. Empty input returns no rows.
- With a reduction, WGSL runs once per member. Choose sum, mean, min, max, count, any or all. `count` returns the row count. Any and all treat nonzero as true. Large groups use tiled partial reductions. Without a reduction, WGSL runs once per group with `groupSize` and member accessors such as `hAt(i)`.
- `{ type: 'feature-set', set: { collection: trees, variableMapping: { h: 'height' }, members } }` keeps one result per primary feature. Supply a Map of primary session IDs to ordered arrays of unique secondary session IDs. Every primary needs an entry, including explicit empty lists. Omit the map to share the entire secondary collection. Use `setSize` and `hAt(i)` in the shader. Guard empty sets.
- Member array and matrix accessors use flattened row-major `nameAt(i, k)` and `nameLength(i)`. A geometry accessor returns the root node for that member. Group construction resolves session IDs on the CPU. Dynamic algorithm memberships use GPU label buffers.

### Global arrays and matrices

`uniforms` holds shared scalars. `uniformArrays` and `uniformMatrices` are shared, read-only storage buffers. Access `weights[index]` and `weights_length` or `matrix[row * matrix_cols + col]`, `matrix_rows` and `matrix_cols`. Lengths and indices are u32. Guard empty inputs. `attributeArrays` and `attributeMatrices` describe per-feature values. Variable matrices use `rows: 'auto'` and a fixed column count. This WGSL interface pads missing cells with zero. Structured fields use strict shapes.

### GeoJSON geometry in WGSL

Use `variableMapping: { road: 'geometry' }` without an array declaration. `properties.geometry` addresses a property. [Example 12](GPGPU-FEATURE-SETS.md#12-traverse-geojson-geometry) traverses two disjoint lines.

- `road_node(index)` reads a preorder node. Visit the subtree in `[road.index, road.next)`. The first child follows the parent. Advance by a child's `next` to reach its sibling.
- `kind` codes are null 0, Point 1, MultiPoint 2, LineString 3, MultiLineString 4, Polygon 5, MultiPolygon 6, GeometryCollection 7 and ring 8. A polygon starts with its exterior ring. Remaining rings are holes.
- `road_points` contains X, Y, Z and dimension. Missing Z is zero. `[pointStart, pointEnd)` covers a node and its descendants. Respect part boundaries and the original CRS. Empty geometries have empty ranges.

## Render geometry and map agreement

[Camera examples](RENDER.md) · [Render API](../../../autk-compute/src/pipelines/render/types.ts)

For visibility across many sampled cameras, pass `viewpoints` and `aggregation` to `renderPipeline`. This path processes views in tiles and uses feature IDs implicitly. For individual pixel attributes, use the [camera matrix form](#camera-pixels-and-gpu-composition).

Use the same projected frame for camera and scene. Compute uses Core mesh builders and leaves reprojection, terrain and map display filters to the application. Buildings use XYZ geometry. Polygons, surfaces, water, parks, roads and polylines are flat. Default road widths use Core's highway rules with a 7-unit fallback. Polylines default to 12 units. Map-only width overrides and randomized missing heights can change agreement.

`tileSize` must be a positive multiple of eight. Class aggregation reports pixel shares. Object aggregation reports `sampleRatio` and optionally `coverage: 'tile-pixels'`. The denominator for coverage is the total number of tile pixels over all samples. Object keys combine separately URL-encoded layer ID and session `autkId` with a colon. A non-null `objectIdProperty` value replaces the ID. Duplicates within a layer are rejected.

Generated windows have their own session IDs and retain `properties.sourceAutkId`. The camera helpers are `generateViewOrigins`, `expandCameraSamples` and `buildCameraMatrices`. Keep `coordinateOrigin` fixed across comparisons.

## Directional measurements

[Examples 25–29](RENDER.md#directional-rendering) · [Directional projection](../../../autk-compute/src/pipelines/render/projection.ts)

Use building layers or a local triangle mesh. Receivers are XYZ Point features or packed local triples. Directions point toward the source. Optional normals mark back-facing surfaces as blocked. Results follow receiver order. A single direction returns a byte mask. Resolution, bias in meters and normal handling affect agreement with rays.

Explicit directions use independent orthographic fits. `directional-interval` interpolates projected positions on the start plane. Split intervals spanning 90° or more. By default both endpoints are included. One sample uses the start. Set `includeEnd: false` for the angular fraction `i / samples`. Depth uses 24-bit quantization and defaults to at most 32 slices per batch within a 256 MiB budget, subject to device limits.

### Projective directional measurements

`projection` accepts an invertible column-major 3 × 3 homography or a synchronous function of the current `DirectionalFrame`. Project local positions onto `right` and `up`, subtract `center` and multiply by `scale`. Rasterization and receiver lookup share the same transform of the fitted XY plane. Keep receivers in the viewport with positive homogeneous w. Outside it the depth test contributes no obstruction. The normal check remains independent. The frame index spans batches.

### Ordered occlusion

- Request `output: 'masks'` in a directional render query to get one byte mask per sample. The default returns summaries and the single-direction mask.
- A prepared render scene's `runGpu(gpu, options)` returns one u32 row per receiver with count, prefix, longest run and suffix. In mask mode the remaining words hold 32 observations each, earliest first in the least significant bit.
- `ComputeGpgpu.reduceRuns(masks, order, signal?)` accepts equal-length byte masks and an ordered list of mask indices. Repeated indices reuse the same observation. Insert `-1` to break a continuous run. The result contains per-receiver `count` and `longestRun`.
- `gpu.orderedRuns(bits, order)` performs the equivalent scan on a packed u32 bit matrix with a one-column u32 order matrix. Use 0xffffffff as a break. Its output columns are count, prefix, longest and suffix.

## Camera pixels and GPU composition

[Examples 45–47 and 72](COMPUTE-CAPABILITIES.md) · [Pixel types and implementation](../../../autk-compute/src/pipelines/render/pixels.ts)

Pass a local triangle `mesh` or `layers` of buildings, polygons, surfaces, water or parks. Supply a column-major 4 × 4 local-to-clip `camera` matrix, positive integer `width` and `height`, and a nonempty `output` array of distinct channel names. Depth in clip space ranges from zero to w. Pixels follow scanline order from the top left.

- `engine.renderPipeline` reads just the selected channels as flat typed arrays.
- `gpu.renderPipeline` keeps each channel as a matrix with one row per pixel. Pass the matrices directly to later workspace operations.
- To reuse geometry, call `engine.prepareRender({ mode: 'pixels', mesh })` once. Pass the view and output selection to `scene.run(view)` or `scene.runGpu(gpu, view)` each time. Call `await scene.dispose()` in a `finally` block. The default `mode: 'directional'` prepares directional measurements.

| Channel | Per pixel | Meaning |
| --- | --- | --- |
| `position` | 3 f32 | Perspective-correct local XYZ |
| `normal` | 3 f32 | Unit face normal from triangle winding |
| `featureId` | 1 u32 | Scene index into `result.features` for the layer ID, session `autkId` and layer-local feature index. Meshes use caller indices or triangle order |
| `layerId` | 1 u32 | Index into `result.layers` for the original layer name. Zero for a raw mesh |
| `depth` | 1 f32 | WebGPU depth in [0, 1], with 1 for background |
| `valid` | 1 u32 | 1 for a visible triangle and 0 for background. Other background fields are zero except depth |

Use `valid` to distinguish background from feature zero. Pass it to directional queries or ray scatter and exclude invalid rows from denominators. Positions, normals and validity must have matching row counts in the same workspace. Supply finite local coordinates, nonzero normals and bounds enclosing all valid receivers. Bounds allow the directional fit without reading the positions back.

## Raycasting

[Examples 30–35](RAYCAST.md) · [Intersection implementation](../../../autk-compute/src/pipelines/raycast/raycast.ts)

### Geometry and measurements

- Use one projected, metric frame. Set `coordinateOrigin` near the site to preserve f32 precision. Building layers use Core's building triangulator, including part heights and optional `buildingHeightScale`. Polygon, surface, park and water layers are planar at z = 0. Layer IDs must be unique. Supply an explicit mesh for other surfaces.
- Alternatively use `mesh: { positions, indices?, featureIndices?, partIndices? }`. Positions are local f32 XYZ triples. Indices are u32 vertex references. Feature and part indices are u32 values per triangle. A mesh without feature indices treats each triangle as a separate feature.
- Origins are XYZ Point features in scene coordinates or local Float32Array triples. Targets and returned positions use scene coordinates. Directions are normalized vectors pointing away from the origin. The CPU builds a bounding volume hierarchy once and WebGPU traverses it in parallel across rays. The intersection test is double-sided. Normals follow triangle winding.
- `sampling` accepts `{ type: 'direction', direction }`, `{ type: 'directions', directions }` or `{ type: 'target', target }`. A target limits the ray to its distance. The default distance interval excludes the first 0.000001 units and includes the upper bound. Use `minDistance` and `maxDistance` to narrow it.
- `any` accepts the first hit encountered during traversal. `closest` selects the minimum distance. `all` sorts by distance with a required `maxHits` of 1–4096. By default each intersected triangle counts. With `distinctBy: 'feature'` only the nearest hit for each feature counts. Equal distances prefer the lower scene feature index and then the lower original triangle index.
- Results have one row per origin and direction in origin-major order. Check `counts[row]`, `truncated[row]` and `hit(row, rank)`. Rank starts at zero. An absent hit yields `undefined`. For layer inputs, each hit reports its layer ID, session autkId, layer-local feature index, original building geometry index as `partIndex`, and scene triangle index. A packed mesh uses the supplied numeric feature and part indices.
- `blockedCounts` counts obstructed directions per origin. Point inputs also return `collection` with observer IDs preserved and `properties.compute.raycast` attached. One direction reports the first hit, count and truncation. Several directions report `blockedCount` and `sampleCount`. The hit's nested autkId identifies the blocker.
- The output needs `4 × origins × directions × (2 + 4 × maxHits)` bytes, with one slot for any or closest. Split large queries along origins or directions to fit the device storage limit. Geometry and the index must each fit a storage binding. Recreate the scene after device loss.

### Custom processing and GPU composition

Pass a trusted `wgslBody` to return an f32 for each retained hit or miss. For example, `if (!hit.found) { return 0.0; } return exp(-0.05 * hit.distance);`. The body sees `originIndex`, `directionIndex`, `direction` and `hit` with found, distance, local position, normal, scene-wide feature index, part index and original triangle index. Read the first value in `values[row]` or use `hit(row, rank)?.value`.

In an `engine.workspace` or `GpuWorkspace.run` callback, call `scene.runGpu(gpu, options)` to retain the result for subsequent kernels. The workspace owns this matrix. A ray row contains u32 count and truncation followed by four words per hit (scene feature index, internal triangle slot, distance bits and custom value bits). Read the last two using `bitcast<f32>`. Prefer `scene.scatter(gpu, options, {inputs, outputs, body})` for per-hit processing. Its body sees `originIndex`, `directionIndex`, `hitCount`, `rank`, `truncated`, `featureIndex`, `hitDistance` and `hitValue`. It runs only for retained hits.

## Current limits

| Constraint | Why it matters | Practical choice |
| --- | --- | --- |
| Dense f32 inputs for built-ins | Collection algorithms with `translation` use local values before conversion. Raw f32 matrices can already have lost distinctions. | Rebase raw coordinates and timestamps before packing. Keep input and reference in the same frame. |
| Explicit numeric preparation | Built-ins expect finite values. They do not infer categories, missing data policies or image decoding. | Prepare numeric fields and split training and evaluation data in the application. |
| Finite device storage | Statistics, scalers and independent model predictions support batching. Full training sets for other algorithms, learned matrices and dense graphs can exceed a binding. | Use `batchSize` on supported operations. Temporal batches must preserve order and run boundaries. |
| Control reads | K-means reads one convergence flag per group of up to four updates. Regression checks rank during training. Compaction and radius queries check output sizes. Each check reads four bytes. | Inspect `gpu.readbacks`. Distinguish synchronization from reading whole columns. |
| Sequential fitted stages | A branch, join or stateless stage needs explicit orchestration. A shared registry can produce name conflicts. | Use `workspace` for custom graphs and distinct algorithm names. |
| Geometry and sampling | Depth and pixel measurements depend on resolution, mesh quality and sample placement. | Compare representative cases with independent references. See the [accuracy review](IMPLEMENTATION-REVIEW.md). |
