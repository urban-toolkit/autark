# Next release

## Breaking change in AutkPlot

Numeric brush axes now use `domain` for data bounds. Update event handlers and saved brush extents on both axes before replaying them with `setBrushExtent`. For example, change `{ kind: 'numeric', range: [2, 8] }` to `{ kind: 'numeric', domain: [2, 8] }`. The values stay in data units. Pixel coordinates, normalized bounds, and categorical keys are unchanged.

## Selecting tiles in AutkMap

Tiles of a tile layer can now be selected and hovered on a flat map, like the features of other layers. See [Selecting tiles](../autk-map/REFERENCE.md#selecting-tiles). An existing map with a basemap notices two changes:

- The layer menu shows the interaction button for the basemap too. Once someone turns it on, `MapEvent.CLICK` and `MapEvent.HOVER` carry the basemap's `layerId` and tile numbers instead of feature IDs. Check `layerId` in listeners that expect features.
- `updateRenderInfo` used to ignore `isClick` and `isHover` for a tile layer. Both now take effect, and `map.ui.changeActiveLayer()` can give Click to one.

## Selections that the layer menu clears in AutkMap

When the layer menu takes Click away from a layer that has a selection, it clears that selection. The map now sends `MapEvent.CLICK` with an empty `selection` for that layer. With `pickOn: 'both'`, this event has no `gesture`.

Giving Click to a layer, in the menu or with `map.ui.changeActiveLayer()`, also cleared the highlights of every other layer. Now only the layer that had Click loses its selection. Highlights that code sets on layers without Click stay.
