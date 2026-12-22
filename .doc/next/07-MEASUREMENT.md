# 7. Make spatial, height and time assumptions inspectable

[Takeaways](AUTARK-TAKEAWAYS.md) · [Projection example](AUTARK-USAGE.md#where-the-public-contracts-stop) · [Next — benchmarks](08-BENCHMARKS.md)

**Decision.** The workspace CRS defines the units of horizontal distances and areas. Choose a projected workspace suitable for the study before loading data. The default remains EPSG:3395. Proximity joins and heatmaps use the same workspace units.

## Choose the workspace once

For a Manhattan study, create a UTM zone 18N workspace and pass its CRS to the map. This example assumes an initialized DB and a canvas.

```ts
await db.setWorkspace('manhattan', { crs: 'EPSG:32618', precisionGrid: 0.01 })
const { crs } = db.getWorkspaceConfiguration()
const map = new AutkMap(canvas, { crs })
await map.init()
```

A radius of 300 now means 300 meters on the UTM grid. A projected area uses square meters. A workspace in feet uses feet and square feet. Projection scale still matters when interpreting those numbers as ground measurements.

[Core](../../autk-core/src/crs.ts) also accepts custom names. Register a definition before using it in Core, Map or DB. DB preserves the name in workspace metadata and passes the definition to DuckDB when transforming coordinates. Both engines must support the underlying projection.

```ts
import { registerCrs } from '@urban-toolkit/autk-core'

registerCrs('STUDY:LOCAL', '+proj=utm +zone=18 +datum=WGS84 +units=us-ft +no_defs')
await db.setWorkspace('feet', { crs: 'STUDY:LOCAL', precisionGrid: 0.01 })
```

## Distance is part of the question

[Urbane](../../usecases/src/urbane/src/config.ts) uses a score radius of 300 map units and measures road lengths and sky sample membership in local UTM meters. [Pulse](../../usecases/src/pulse/data.ts) calls its radius `nearDistanceMapUnits` and still accepts the old `nearDistanceMeters` field. [TaxiVis](../../usecases/src/taxivis/proj.ts) uses the workspace CRS for map points and SQL heatmap cells. [Shadows](../../usecases/src/shadows/src/grid.ts) transforms receiver grids from the same workspace as the buildings.

**Current API example.** Reproduce the local effect with the same core transforms used in the [study script](../../usecases/scripts/study-paper-apps.mjs).

```ts
import {
  createCoordinateTransform, DEFAULT_WORKSPACE_CRS, lonLatToCrs
} from '@urban-toolkit/autk-core'

const [x, y] = lonLatToCrs(DEFAULT_WORKSPACE_CRS, -73.9712, 40.7831)
const toLocal = createCoordinateTransform(DEFAULT_WORKSPACE_CRS, 'EPSG:32618')
const [a, b] = toLocal([x, y])

export function separation(eastOffset: number) {
  const [c, d] = toLocal([x + eastOffset, y])
  return Math.hypot(c - a, d - b)
}
```

At this point, 300 and 650 units east correspond to 227.4 and 492.7 meters on the UTM grid. A point 250 local grid meters east would be inside a local 300-meter search and outside the default 300-unit search. This illustrates a boundary choice at one location. It does not quantify affected buildings or events. A different location requires its own projection and reference calculation.

[Regression tests](../../autk-db/test/workspace-precision.test.ts) compare points 250 local grid meters apart in New York and San Francisco. A 300-unit DB search includes the point in the local UTM workspace and excludes it in World Mercator in both cities.

## Building heights and terrain

[Core](../../autk-core/src/building-feature.ts) resolves wall heights in meters. [Map](../../autk-map/src/map.ts) passes its workspace CRS to the building triangulator. It converts wall bases, wall tops and explicit roof heights into the same projected units as terrain. A 30-meter building in a US survey foot workspace rises about 98.425 feet. Roof pitch uses the projected footprint directly.

For [Compute](../../autk-compute/src/pipelines/render/types.ts), supply the CRS on the building layer when coordinates use other units. This works for rendering, directional analysis and raycasting.

```ts
const layer = {
  id: 'buildings',
  type: 'buildings' as const,
  collection: buildings,
  crs: db.getWorkspaceConfiguration().crs
}
```

All scene coordinates must already share the same CRS. Explicit mesh vertices and camera positions use scene units. Omitting the building CRS preserves meter heights. Horizontal reprojection preserves existing Z coordinates. Neither conversion changes the vertical datum or compensates for projection distortion.

[Urbane](../../usecases/src/urbane/src/compute-impact.ts) and [shared massing](../../usecases/src/shared/building-massing.ts) use the same wall resolver as triangulation. The application decides how to handle missing or invalid heights.

```ts
import { resolveBuildingParts } from '@urban-toolkit/autk-core'

const spans = resolveBuildingParts(feature).flatMap(({ geometryIndex, wall }) =>
  wall.status === 'valid'
    ? [{ geometryIndex, meters: wall.topMeters - wall.baseMeters }]
    : []
)
```

| Fixture | Expected compatibility behavior |
| --- | --- |
| Building height 30, part levels 4 | Part override wins across the tag group. Top is 13.6 m. |
| Height 18, minimum level 2 | Base is 6.8 m. Wall span is 11.2 m. |
| Height 12, minimum level −1, no other minimum tag | Core and Urbane use a base of zero. |
| Explicit zero with base zero | Invalid wall. Distinguish from an absent height tag. |
| No height tags | Mark missing and let the caller decide whether to skip or estimate. |

The renderer uses numeric-prefix parsing. Supply numeric meter values for height tags and normalize values with other unit suffixes before loading. Keep Shadows' deterministic imputation separate from the renderer's optional random fallback. Compare wall elevations before roof generation to avoid confusing roof peaks with wall tops.

## Time needs a policy before an API

[TaxiVis](../../usecases/src/taxivis/sql.ts) encodes floating civil timestamps through UTC arithmetic. [Pulse](../../usecases/src/pulse/data.ts) bins timestamped events and aligns the distributed beats to UTC. [Shadows](../../usecases/src/shadows/src/solar.ts) resolves local civil times, chooses the earlier repeated occurrence and handles gaps. PLUTO's annual releases are observation labels.

Start with test fixtures for a repeated hour, a nonexistent hour, local midnight and a half-open end boundary. Store zone, recurrence and ambiguity policy alongside a time range. Changing the Pulse time basis would require regenerating the offline analysis. Avoid silently reinterpreting historical URLs.
