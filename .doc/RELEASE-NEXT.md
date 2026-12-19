# Next release

## Breaking change in AutkPlot

Numeric brush axes now use `domain` for data bounds. Update event handlers and saved brush extents on both axes before replaying them with `setBrushExtent`. For example, change `{ kind: 'numeric', range: [2, 8] }` to `{ kind: 'numeric', domain: [2, 8] }`. The values stay in data units. Pixel coordinates, normalized bounds, and categorical keys are unchanged.
