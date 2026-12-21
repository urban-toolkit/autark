# Compute examples

[Start with the engine](../../next/05-COMPUTE.md) · [Shared setup](#shared-setup) · [API contracts](REFERENCE.md) · [Validation](IMPLEMENTATION-REVIEW.md)

For a first pass, [summarize heights](ML-AND-EXTENSIBILITY.md#01-describe-one-column), [write a formula](GPGPU-FEATURE-SETS.md#07-multiply-each-height-by-a-shared-scalar), [register an algorithm](ML-AND-EXTENSIBILITY.md#48-check-register-inspect-and-remove-an-algorithm), [keep results on the GPU](WORKSPACE.md#53-pass-a-feature-calculation-to-an-algorithm) and [save a trained pipeline](MODELS.md#68-restore-a-supervised-pipeline-and-predict-on-a-new-site).

## Run the examples

Run these commands from the repository root. The first two work without a GPU. The others use the built workspace package and a WebGPU-enabled Chrome installation.

```sh
node autk-compute/test/run-examples.mjs --list
node autk-compute/test/run-examples.mjs --source 07
make build
node autk-compute/test/run-examples.mjs 07
node autk-compute/test/run-examples.mjs
```

`--source` prints a complete TypeScript example, including the shared data and any setup specific to the section. To copy a block by hand, include the [shared setup](#shared-setup) and any setup at the start of its section. Each `// =>` comment gives the expected console value. The runner type-checks the code and compares numeric results with an absolute tolerance of 0.00001.

## Choose a chapter

- [How do algorithms work?](ML-AND-EXTENSIBILITY.md)
- [How do I train once and predict later?](MODELS.md)
- [Who receives a result and which features can it read?](GPGPU-FEATURE-SETS.md)
- [Can a feature contain a geometry, series or image?](FIELDS.md)
- [What stays on the GPU?](WORKSPACE.md)
- [How much of the scene is visible?](RENDER.md)
- [What blocks a ray?](RAYCAST.md)
- [How do I implement a research method?](COMPUTE-CAPABILITIES.md)

## Shared setup

Use one `AutkComputeEngine` for the pipelines, prepared scenes and workspace. The namespace import also makes standalone utilities, types and extension APIs available. If you only need the engine, import `{ AutkComputeEngine }` directly.

Four observations have heights 2, 4, 10 and 12 meters. Each point has a session ID, a district and a synthetic cost equal to three times its height plus one. The helper `column` extracts one field from the returned collection.

```ts
import * as C from '@urban-toolkit/autk-compute';
import type { Feature, FeatureCollection, Geometry, Point } from 'geojson';

// GeoJSON permits extra fields. Declare the session ID on our input rows.
type Identified<G extends Geometry = Geometry> = {
  type: 'FeatureCollection';
  features: (Feature<G> & { autkId: number })[];
};
const engine = new C.AutkComputeEngine();
const sites: Identified<Point> = {
  type: 'FeatureCollection',
  features: [2, 4, 10, 12].map((height, i) => ({
    type: 'Feature', autkId: 11 + i,
    geometry: { type: 'Point', coordinates: [i, 0, height] },
    properties: { height, district: i < 2 ? 'A' : 'B', cost: 3 * height + 1 },
  })),
};

function column(fc: FeatureCollection<Geometry | null>, name: string) {
  return fc.features.map(f => f.properties!.compute[name]);
}
```

## How can I inspect the registry?

- [58. Inspect the shared algorithm registry](ML-AND-EXTENSIBILITY.md#58-inspect-the-shared-algorithm-registry)

## Built-in algorithms

- [01. Describe one column](ML-AND-EXTENSIBILITY.md#01-describe-one-column)
- [02. Standardize two columns](ML-AND-EXTENSIBILITY.md#02-standardize-two-columns)
- [03. Cluster observations with K-means](ML-AND-EXTENSIBILITY.md#03-cluster-observations-with-k-means)
- [04. Fit a line and inspect its error](ML-AND-EXTENSIBILITY.md#04-fit-a-line-and-inspect-its-error)

## Projection and spatial autocorrelation

- [78. Project two attributes onto one principal component](ML-AND-EXTENSIBILITY.md#78-project-two-attributes-onto-one-principal-component)
- [79. Inspect the covariance eigenvalues](ML-AND-EXTENSIBILITY.md#79-inspect-the-covariance-eigenvalues)
- [80. Measure global spatial autocorrelation](ML-AND-EXTENSIBILITY.md#80-measure-global-spatial-autocorrelation)
- [81. Define neighbors by feature identity](ML-AND-EXTENSIBILITY.md#81-define-neighbors-by-feature-identity)
- [82. Reuse a neighborhood for several attributes](ML-AND-EXTENSIBILITY.md#82-reuse-a-neighborhood-for-several-attributes)

## Neighbors and density

- [88. Predict a cost from nearby observations](ML-AND-EXTENSIBILITY.md#88-predict-a-cost-from-nearby-observations)
- [89. Classify a new observation by vote](ML-AND-EXTENSIBILITY.md#89-classify-a-new-observation-by-vote)
- [90. Find clusters and noise with DBSCAN](ML-AND-EXTENSIBILITY.md#90-find-clusters-and-noise-with-dbscan)
- [91. Apply two reductions to one neighbor search](ML-AND-EXTENSIBILITY.md#91-apply-two-reductions-to-one-neighbor-search)
- [92. Count neighbors and label connected groups](ML-AND-EXTENSIBILITY.md#92-count-neighbors-and-label-connected-groups)

## Random samples and spatial inference

- [93. Reproduce a sequence of uniform samples](ML-AND-EXTENSIBILITY.md#93-reproduce-a-sequence-of-uniform-samples)
- [94. Shuffle rows without replacement](ML-AND-EXTENSIBILITY.md#94-shuffle-rows-without-replacement)
- [95. Weight neighboring observations](ML-AND-EXTENSIBILITY.md#95-weight-neighboring-observations)
- [96. Test positive spatial autocorrelation](ML-AND-EXTENSIBILITY.md#96-test-positive-spatial-autocorrelation)

## Scaling, density and prediction

- [97. Scale a column to the unit interval](ML-AND-EXTENSIBILITY.md#97-scale-a-column-to-the-unit-interval)
- [98. Read the correlation matrix](ML-AND-EXTENSIBILITY.md#98-read-the-correlation-matrix)
- [99. Estimate density at new locations](ML-AND-EXTENSIBILITY.md#99-estimate-density-at-new-locations)
- [100. Shrink a regression slope](ML-AND-EXTENSIBILITY.md#100-shrink-a-regression-slope)
- [101. Predict a binary class](ML-AND-EXTENSIBILITY.md#101-predict-a-binary-class)

## Shortest paths

- [102. Find the cheapest route from one source](ML-AND-EXTENSIBILITY.md#102-find-the-cheapest-route-from-one-source)
- [103. Find the closest of two sources](ML-AND-EXTENSIBILITY.md#103-find-the-closest-of-two-sources)

## Matrix memory

- [104. Track live and peak matrix storage](ML-AND-EXTENSIBILITY.md#104-track-live-and-peak-matrix-storage)

## How do I register an algorithm?

- [48. Check, register, inspect and remove an algorithm](ML-AND-EXTENSIBILITY.md#48-check-register-inspect-and-remove-an-algorithm)

## How does execute learn or compose operations?

- [49. Teach a custom model to learn a baseline](ML-AND-EXTENSIBILITY.md#49-teach-a-custom-model-to-learn-a-baseline)
- [50. Compose two algorithms in one workspace](ML-AND-EXTENSIBILITY.md#50-compose-two-algorithms-in-one-workspace)

## When should I call fit instead of run?

- [05. Reuse a fitted transformation](MODELS.md#05-reuse-a-fitted-transformation)
- [06. Save a model and predict a new value](MODELS.md#06-save-a-model-and-predict-a-new-value)

## Training and saving pipelines

- [67. Train a scaler and a clustering model together](MODELS.md#67-train-a-scaler-and-a-clustering-model-together)
- [68. Restore a supervised pipeline and predict on a new site](MODELS.md#68-restore-a-supervised-pipeline-and-predict-on-a-new-site)

## What is the difference between parameters and a model?

- [69. Give a custom algorithm structured options](MODELS.md#69-give-a-custom-algorithm-structured-options)
- [70. Save a learned matrix alongside category names](MODELS.md#70-save-a-learned-matrix-alongside-category-names)

## Can I keep using the GPU after loading a model?

- [71. Feed predictions from a restored pipeline into a GPU reduction](MODELS.md#71-feed-predictions-from-a-restored-pipeline-into-a-gpu-reduction)

## Feature calculations

- [07. Multiply each height by a shared scalar](GPGPU-FEATURE-SETS.md#07-multiply-each-height-by-a-shared-scalar)
- [08. Return several fields in one pass](GPGPU-FEATURE-SETS.md#08-return-several-fields-in-one-pass)
- [09. Weight a per-feature array](GPGPU-FEATURE-SETS.md#09-weight-a-per-feature-array)
- [10. Index a per-feature matrix and a shared matrix](GPGPU-FEATURE-SETS.md#10-index-a-per-feature-matrix-and-a-shared-matrix)
- [11. Handle variable-length matrices](GPGPU-FEATURE-SETS.md#11-handle-variable-length-matrices)
- [12. Traverse GeoJSON geometry](GPGPU-FEATURE-SETS.md#12-traverse-geojson-geometry)

## Groups and relationships

- [13. Reduce a whole collection](GPGPU-FEATURE-SETS.md#13-reduce-a-whole-collection)
- [14. Sum heights by district](GPGPU-FEATURE-SETS.md#14-sum-heights-by-district)
- [15. Write a custom group calculation](GPGPU-FEATURE-SETS.md#15-write-a-custom-group-calculation)
- [16. Compare each site with one shared set](GPGPU-FEATURE-SETS.md#16-compare-each-site-with-one-shared-set)
- [17. Supply different neighbors for each site](GPGPU-FEATURE-SETS.md#17-supply-different-neighbors-for-each-site)
- [18. Read a related array, matrix and geometry](GPGPU-FEATURE-SETS.md#18-read-a-related-array-matrix-and-geometry)

## How do I extract numbers for another algorithm?

- [59. Analyze a point, a time series and an image patch per feature](FIELDS.md#59-analyze-a-point-a-time-series-and-an-image-patch-per-feature)

## Structured inputs and outputs

- [60. Transform a color image per site](FIELDS.md#60-transform-a-color-image-per-site)
- [61. Scale irregular time series without changing the timestamps](FIELDS.md#61-scale-irregular-time-series-without-changing-the-timestamps)
- [62. Return a translated geometry](FIELDS.md#62-return-a-translated-geometry)

## What if the result has a different shape?

- [63. Return a matrix with a different row count](FIELDS.md#63-return-a-matrix-with-a-different-row-count)
- [64. Bind two target columns in order](FIELDS.md#64-bind-two-target-columns-in-order)

## How do I avoid downloading a large result?

- [65. Keep tensors on the GPU and download just one field](FIELDS.md#65-keep-tensors-on-the-gpu-and-download-just-one-field)
- [66. Pass an algorithm result to a GPGPU program](FIELDS.md#66-pass-an-algorithm-result-to-a-gpgpu-program)

## How do I reuse the building blocks of native algorithms?

- [73. Center new observations with training means](WORKSPACE.md#73-center-new-observations-with-training-means)
- [74. Find the two nearest sites](WORKSPACE.md#74-find-the-two-nearest-sites)
- [75. Select the two highest scores per row](WORKSPACE.md#75-select-the-two-highest-scores-per-row)
- [76. Solve two least squares problems together](WORKSPACE.md#76-solve-two-least-squares-problems-together)
- [77. Register a nearest neighbor distance algorithm](WORKSPACE.md#77-register-a-nearest-neighbor-distance-algorithm)

## Keeping results on the GPU

- [53. Pass a feature calculation to an algorithm](WORKSPACE.md#53-pass-a-feature-calculation-to-an-algorithm)
- [54. Fit once and predict on a new matrix](WORKSPACE.md#54-fit-once-and-predict-on-a-new-matrix)
- [55. Read just the cluster centers](WORKSPACE.md#55-read-just-the-cluster-centers)
- [56. Use a summary as a kernel input](WORKSPACE.md#56-use-a-summary-as-a-kernel-input)
- [57. Compose class visibility with a numerical reduction](WORKSPACE.md#57-compose-class-visibility-with-a-numerical-reduction)

## Ordering and spatial search

- [83. Count categories and find their starting positions](WORKSPACE.md#83-count-categories-and-find-their-starting-positions)
- [84. Sort rows or keep the permutation](WORKSPACE.md#84-sort-rows-or-keep-the-permutation)
- [85. Keep selected rows](WORKSPACE.md#85-keep-selected-rows)
- [86. Find every site within a radius](WORKSPACE.md#86-find-every-site-within-a-radius)
- [87. Reuse a point index](WORKSPACE.md#87-reuse-a-point-index)

## GPU workspaces

- [36. Upload, map, release and read](WORKSPACE.md#36-upload-map-release-and-read)
- [37. Transpose and multiply matrices](WORKSPACE.md#37-transpose-and-multiply-matrices)
- [38. Reduce columns independently](WORKSPACE.md#38-reduce-columns-independently)
- [39. Reduce fixed groups of row indices](WORKSPACE.md#39-reduce-fixed-groups-of-row-indices)
- [40. Compute group labels on the GPU](WORKSPACE.md#40-compute-group-labels-on-the-gpu)
- [41. Scatter votes into a histogram](WORKSPACE.md#41-scatter-votes-into-a-histogram)
- [42. Count runs from ordinary or packed masks](WORKSPACE.md#42-count-runs-from-ordinary-or-packed-masks)

## When do I need a complete shader?

- [43. Dispatch a complete shader](WORKSPACE.md#43-dispatch-a-complete-shader)
- [44. Run a named pass on an existing buffer](WORKSPACE.md#44-run-a-named-pass-on-an-existing-buffer)
- [52. Extend the low-level pipeline](WORKSPACE.md#52-extend-the-low-level-pipeline)

## How do I cancel work?

- [51. Cancel work and recognize the error](WORKSPACE.md#51-cancel-work-and-recognize-the-error)

## Cameras and visibility

- [19. Generate camera origins, directions and matrices](RENDER.md#19-generate-camera-origins-directions-and-matrices)
- [20. Measure pixel shares by class](RENDER.md#20-measure-pixel-shares-by-class)
- [21. Measure object visibility](RENDER.md#21-measure-object-visibility)
- [22. Count visible pixels and choose an object key](RENDER.md#22-count-visible-pixels-and-choose-an-object-key)
- [23. Generate viewpoints at building windows](RENDER.md#23-generate-viewpoints-at-building-windows)
- [24. Render flat layers and lines](RENDER.md#24-render-flat-layers-and-lines)

## Directional rendering

- [25. Test one direction](RENDER.md#25-test-one-direction)
- [26. Include surface orientation](RENDER.md#26-include-surface-orientation)
- [27. Track masks and uninterrupted runs across batches](RENDER.md#27-track-masks-and-uninterrupted-runs-across-batches)
- [28. Interpolate an interval on one projection plane](RENDER.md#28-interpolate-an-interval-on-one-projection-plane)
- [29. Apply a projective transform](RENDER.md#29-apply-a-projective-transform)

## Ray queries

- [30. Ask whether any object blocks a ray](RAYCAST.md#30-ask-whether-any-object-blocks-a-ray)
- [31. Find the closest hit in a distance range](RAYCAST.md#31-find-the-closest-hit-in-a-distance-range)
- [32. Keep multiple hits and detect truncation](RAYCAST.md#32-keep-multiple-hits-and-detect-truncation)
- [33. Stop at a target point](RAYCAST.md#33-stop-at-a-target-point)
- [34. Evaluate several directions and customize the hit value](RAYCAST.md#34-evaluate-several-directions-and-customize-the-hit-value)
- [35. Identify the blocker from GeoJSON](RAYCAST.md#35-identify-the-blocker-from-geojson)

## Combining pipelines

- [45. Read the visible surface at each pixel](COMPUTE-CAPABILITIES.md#45-read-the-visible-surface-at-each-pixel)
- [46. Use camera pixels as directional receivers](COMPUTE-CAPABILITIES.md#46-use-camera-pixels-as-directional-receivers)
- [47. Trace camera rays and count hits by owner](COMPUTE-CAPABILITIES.md#47-trace-camera-rays-and-count-hits-by-owner)
- [72. Combine two render passes in one workspace](COMPUTE-CAPABILITIES.md#72-combine-two-render-passes-in-one-workspace)
