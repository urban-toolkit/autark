# 2. How views agree on a feature

Urban Pulse shows the same records on two maps, in three rankings and in a similarity view. Each view can sort or filter the data differently. A click on the first similarity result used to travel through several conversions before the application could highlight the corresponding row in a ranking. Pulse maintained six separate lookups to do that work.

Even a single map can have several orders. Suppose a layer contains lots A, B and C. B has no drawable geometry, so C is the second shape on the map, the third record in the source and perhaps the first row in a sorted chart. With zero-based positions, a map click on C would send 1. Reading row 1 in the source would select B.

## What changed in the selection API

Core now assigns a top-level `feature.autkId` to each feature missing one. Map picks, Plot selections and other feature interactions carry these session IDs. Each consumer translates the IDs into its own local positions. [Urban Pulse](../../usecases/src/pulse/selection.ts) now keeps one application lookup for the city-specific keys it saves and restores.

**Numeric selections changed meaning.** Existing handlers that pass selections directly between views can stay in place when both views share the same identified features. Convert any array positions you supply yourself. For example, to select the first source row, replace `plot.setSelection([0])` with `plot.setSelection(plot.getFeatureIndex().idsAt([0]))`.

## Follow one lot through a reorder

The [FeatureIndex](../../autk-core/src/feature-identity.ts) constructor fills in missing IDs on the original features. Here we select C from the source and find it in a chart that omits B and lists C first.

```ts
import { FeatureIndex } from '@urban-toolkit/autk-core'
import type { FeatureCollection } from 'geojson'

const lots: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: ['A', 'B', 'C'].map(key => ({
    type: 'Feature', geometry: null, properties: { key },
  })),
}

const selected = new FeatureIndex(lots).idsAt([2])
const chart = { ...lots, features: [lots.features[2], lots.features[0]] }
console.log(new FeatureIndex(chart).positionsOf(selected)) // [0]
```

C moved from position 2 to position 0. Its ID stayed the same. An index describes one snapshot of the order, so rebuild it after reordering. When a view contains only a subset, `positionsOf()` skips IDs absent from that view.

## Connect a map to a sorted plot

Once both views use the same identified lots, the application only needs to decide which layer should drive the plot. With picking enabled for `lots`, the handler can pass the selection straight through.

```ts
import { MapEvent, type AutkMap, type MapClickEventData } from '@urban-toolkit/autk-map'
import type { AutkPlot } from '@urban-toolkit/autk-plot'

export function linkLots(map: AutkMap, plot: AutkPlot) {
  const onClick = ({ layerId, selection }: MapClickEventData) => {
    if (layerId === 'lots') plot.setSelection(selection)
  }
  map.events.on(MapEvent.CLICK, onClick)
  return () => map.events.off(MapEvent.CLICK, onClick)
}
```

Call the returned function when either view closes. For a shared URL, save a durable key such as a parcel number and resolve it against the newly loaded data. The [camera and region helpers](06-WORKSPACE-UI.md) restore the view. The application decides when the data is ready to restore its selection.

## Why this also matters for geometry

Map and Compute now share [Core geometry builders](../archive/coordination/TRIANGULATION.md) and [building height rules](../archive/coordination/BUILDING-HEIGHTS.md). A building can produce many triangles, and a feature with invalid geometry can produce none. Keeping the source identity through those steps lets the app associate a pick or visibility measurement with the building that produced it. For studies that estimate missing heights, supply the same estimates to both views.

[Next — When a selection needs a filter](03-ANALYTICAL-WORKFLOWS.md)
