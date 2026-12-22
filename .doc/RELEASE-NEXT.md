# Next release

## WMS servers and ArcGIS image services in AutkMap

A tile layer can now also use a server that is asked for a box, not for a tile number, such as a WMS server or an ArcGIS image service. Write `{bbox-epsg-3857}` in `urlTemplate` where the box goes. See [WMS servers and ArcGIS image services](../autk-map/REFERENCE.md#wms-servers-and-arcgis-image-services). Templates with `{z}`, `{x}` and `{y}` work as before.

## Breaking change in AutkPlot

Numeric brush axes now use `domain` for data bounds. Update event handlers and saved brush extents on both axes before replaying them with `setBrushExtent`. For example, change `{ kind: 'numeric', range: [2, 8] }` to `{ kind: 'numeric', domain: [2, 8] }`. The values stay in data units. Pixel coordinates, normalized bounds, and categorical keys are unchanged.
