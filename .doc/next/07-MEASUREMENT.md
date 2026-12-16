# 7. Make spatial, height and time assumptions inspectable

[Takeaways](AUTARK-TAKEAWAYS.md) · [Projection example](AUTARK-USAGE.md#where-the-public-contracts-stop) · [Next — benchmarks](08-BENCHMARKS.md)

**Decision.** Establish a single source of truth for the heights used by triangulation. Preserve current DB proximity semantics and add an explicit option for measurement in a local projected CRS. Document temporal policies with fixtures before proposing a general time engine.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Pulse labels a projected proximity radius as meters. Urbane also mixes workspace and local distance bases across operations. | Application implementation issue · observed semantics | Document which operations use each basis. Apps can choose a projected workspace using the existing DB configuration. The change to actual query membership is unmeasured. |
| Proximity queries need a measurement CRS separate from storage | Missing library capability | Add an opt-in DB option and preserve documented workspace-unit behavior by default. |
| Analyses can resolve a different wall base than the triangulator | Application implementation issue · demonstrated by source and fixture | Align the consumer with the intended wall semantics. The study did not count affected buildings. |
| Core's effective part and height rules are private | Library usability gap | Expose the existing rules through a supported resolver and use it in triangulation. Apps retain missing-height and imputation policy. |
| The apps use different calendar and time-zone rules | Application responsibility | Document each policy and use fixtures to establish any shared requirement before designing a time API. |

## Distance is part of the question

[Urbane joins](../../usecases/src/urbane/data.ts#L98) use the [default radius of 300](../../usecases/src/urbane/config.ts). [Pulse](../../usecases/src/urban-pulse/heatmap.ts#L226) passes its manifest's `nearDistanceMeters` value of 650 to a heatmap. [NearConfig](../../autk-db/src/use-cases/spatial-join/interfaces.ts#L21) defines distances in workspace units. The default workspace is EPSG:3395. [Urbane's sky analysis](../../usecases/src/urbane/sky-impact.ts) independently projects road samples and footprint vertices into EPSG:32618 before measuring their separation.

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

### Proposed DB contract

An application can already use `setWorkspace(name, { crs, precisionGrid })` before loading data. Choose that route first when all operations can share a local CRS. The additional option is useful when display and storage must stay in the original workspace.

```ts
import type { NearConfig } from '@urban-toolkit/autk-db'

type MeasuredNear = NearConfig & {
  measurementCrs?: string
}

export const localSearch: MeasuredNear = {
  distance: 300,
  measurementCrs: 'EPSG:32618',
  useCentroid: false
}
```

This is a **proposed extension**. The current API does not implement the additional field. Structural TypeScript compatibility alone cannot prove runtime support.

- With no option, generate the current SQL. Initially accept only projected measurement CRSs with supported meter units. Reject invalid or unsupported configurations with a clear error. Record both workspace and measurement CRS in the query description.
- Reproject both geometries before calculating centroids when centroid mode is enabled. Full-geometry mode measures the closest separation. Preserve the current 2D treatment of geometry. A road midpoint to footprint test still needs a midpoint input.
- Use the same distance basis in [NEAR and distance-weighted SQL](../../autk-db/src/use-cases/spatial-join/queries.ts) and [heatmap joins](../../autk-db/src/use-cases/build-heatmap/use-case.ts). Keep the output raster grid and smoothing parameters unchanged. A new search radius alone does not give a grid equal-area cells.
- Compare SQL plans for direct transforms and preprojected temporary columns. Include the cost of projection, cleaning up scratch tables and invalidating caches on layer replacement. Key caches by CRS, centroid mode, distance and input revision.

## Heights should agree with the mesh

[Core normalization](../../autk-core/src/building-feature.ts) preserves each part's geometry index. Its internal `getBuildingParts` resolves inherited attributes by tag group. A [private triangulator method](../../autk-core/src/triangulator-buildings.ts#L139) then applies the 3.4-meter floor conversion. [Urbane](../../usecases/src/urbane/impact.ts#L37), [Shadows](../../usecases/src/shadows/engine/heights.ts) and [shared massing](../../usecases/src/shared/building-massing.ts#L39) independently repeat portions of those rules.

**Proposed core API.** Return one record for every normalized part, even when a wall cannot be built. Expose effective values and provenance before applying any fallback.

```ts
import type { Feature, Geometry } from 'geojson'

type Wall =
  | { status: 'valid'; baseMeters: number; topMeters: number;
      topTag: string; baseTag: string | null }
  | { status: 'missing' | 'invalid'; reason: string }

declare function resolveBuildingParts(feature: Feature<Geometry | null>):
  readonly { geometryIndex: number; geometry: Geometry; wall: Wall }[]

export function wallSpans(feature: Feature) {
  return resolveBuildingParts(feature).flatMap(({ geometryIndex, wall }) =>
    wall.status === 'valid'
      ? [{ geometryIndex, span: wall.topMeters - wall.baseMeters }]
      : [])
}
```

| Fixture | Expected compatibility behavior |
| --- | --- |
| Building height 30, part levels 4 | Part override wins across the tag group. Top is 13.6 m. |
| Height 18, minimum level 2 | Base is 6.8 m. Wall span is 11.2 m. |
| Height 12, minimum level −1, no other minimum tag | Current triangulator falls back to base zero. Urbane's local conversion can yield −3.4 m. |
| Explicit zero with base zero | Invalid wall. Distinguish from an absent height tag. |
| No height tags | Mark missing and let the caller decide whether to skip or estimate. |

The renderer currently uses numeric-prefix parsing. Sharing it should not silently introduce new unit conversions. Record malformed and unit-bearing tag fixtures before tightening parsing. Keep Shadows' deterministic imputation separate from the renderer's optional random fallback. Compare wall elevations before roof generation to avoid confusing roof peaks with wall tops.

## Time needs a policy before an API

[TaxiVis](../../usecases/src/taxivis/sql.ts) encodes floating civil timestamps through UTC arithmetic. [Pulse](../../usecases/src/urban-pulse/data.ts) bins timestamped events and aligns the distributed beats to UTC. [Shadows](../../usecases/src/shadows/engine/time.ts) resolves local civil times, chooses the earlier repeated occurrence and handles gaps. PLUTO's annual releases are observation labels.

Start with test fixtures for a repeated hour, a nonexistent hour, local midnight and a half-open end boundary. Store zone, recurrence and ambiguity policy alongside a time range. Changing the Pulse time basis would require regenerating the offline analysis. Avoid silently reinterpreting historical URLs.

## Implementation roadmap

1. **Characterize current outputs.** Run [building tests](../../autk-core/test/triangulator-buildings.test.ts) and [Shadows height tests](../../usecases/test/shadows/shadow-profiler-heights.test.ts). Add the fixtures above and verify actual mesh vertices. Compare legacy proximity queries against recorded memberships.
2. **Extract the core resolver.** Route the triangulator through it before migrating analyses. Verify map, DB, compute and plot consumers, declarations and package builds. Report every changed part and inspect differences before replacing the local resolvers.
3. **Prototype measurement CRS.** Compare NYC and San Francisco synthetic point pairs just inside, on and outside the threshold with data loaded in EPSG:32618 and EPSG:32610 respectively. Add polygons with holes, weighted joins and heatmap counts before smoothing. Test both centroid modes.
4. **Review scientific changes.** Publish a per-fixture difference table of added and removed IDs, changed wall spans, estimated parts and processing time. Require unchanged legacy results with options omitted. Describe any intentional change in app output before adopting new defaults.
