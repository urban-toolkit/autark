# Next release

## Breaking change in AutkPlot

Numeric brush axes now use `domain` for data bounds. Update event handlers and saved brush extents on both axes before replaying them with `setBrushExtent`. For example, change `{ kind: 'numeric', range: [2, 8] }` to `{ kind: 'numeric', domain: [2, 8] }`. The values stay in data units. Pixel coordinates, normalized bounds, and categorical keys are unchanged.

## AutkCompute analytics

Compute now provides [16 built-ins](archive/compute/ML-AND-EXTENSIBILITY.md). The latest additions are min-max scaling, a correlation matrix, Gaussian KDE, ridge regression, binary logistic regression and shortest paths from one or multiple sources. Existing calls keep their defaults. `GpuWorkspace.memory` reports live and peak matrix bytes. The [validation report](archive/compute/ALGORITHM-VALIDATION.md) includes independent references, reproducible benchmarks and known limits.

- Dense collection algorithms can preserve local differences in large coordinates and timestamps. Statistics, scalers and independent predictions support bounded batches. The workspace adds grouped iterations and exact indexes for wider vectors. See [examples and measurements](archive/compute/SCALING.md).
- Prepare a `ComputeRaycast` scene and trace directional or target rays. Query any, closest or multiple intersections, process hits with custom WGSL and reuse render or ray outputs in a GPU workspace.
- Run standardization, descriptive statistics, K-means and linear regression on WebGPU. Register custom algorithms through the same extension interface and reuse fitted models across collections.
- Use grouped, collection and related-feature scopes with optional parallel reductions. Existing per-feature calls keep their defaults.
- Request per-object image coverage alongside visibility frequency. Prepare a directional scene for repeated occlusion queries and ordered depth batches.

The [Compute reference](archive/compute/REFERENCE.md#gpu-algorithms) documents the numeric, identity and resource contracts. Shadows uses prepared directional rendering, temporal reductions and ray-based attribution. Its explicit forward and inverse methods remain experimental.

## Selecting tiles in AutkMap

Tiles of a tile layer can now be selected and hovered on a flat map, like the features of other layers. See [Selecting tiles](../autk-map/REFERENCE.md#selecting-tiles). An existing map with a basemap notices two changes:

- The layer menu shows the interaction button for the basemap too. Once someone turns it on, `MapEvent.CLICK` and `MapEvent.HOVER` carry the basemap's `layerId` and tile numbers instead of feature IDs. Check `layerId` in listeners that expect features.
- `updateRenderInfo` used to ignore `isClick` and `isHover` for a tile layer. Both now take effect, and `map.ui.changeActiveLayer()` can give Click to one.

## Selections that the layer menu clears in AutkMap

When the layer menu takes Click away from a layer that has a selection, it clears that selection. The map now sends `MapEvent.CLICK` with an empty `selection` for that layer, and so it does for `map.controls.layers.setInteraction()`. With `pickOn: 'both'`, this event has no `gesture`.

Giving Click to a layer, in the menu or with `map.ui.changeActiveLayer()`, also cleared the highlights of every other layer. Now only the layer that had Click loses its selection. Highlights that code sets on layers without Click stay.
