# Module interoperability

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Data flow examples](DATA-FLOW-AND-SYNCHRONIZATION.md) · [Current library inventory](LIBRARY-INVENTORY.md)

**Decision.** Core defines common representations. Each module performs its own operations. UI offers optional helpers for interactions. The application chooses the authoritative data, connects modules, decides what to persist and handles the consequences of a change. This is the [repository convention](../../../AGENTS.md#module-interoperability). The group proposals describe candidate APIs.

## Dependency audit

At `c9663de3` the manifests declare the following Autark package dependencies. This table concerns reusable packages. An application can import any combination.

| Package | Existing internal dependencies | Responsibility |
| --- | --- | --- |
| [Core](../../../autk-core/package.json) | None | Collections, geometry, identity, shared semantic types and pure helpers |
| [DB](../../../autk-db/package.json) | Core | Storage, SQL compilation, joins, aggregation, explicit reads and writes |
| [Map](../../../autk-map/package.json) | Core | Render, pick, draw, highlight and mask |
| [Plot](../../../autk-plot/package.json) | Core | Filter supplied rows, transform, maintain provenance and report interactions |
| [Compute](../../../autk-compute/package.json) | Core | Compute values and render metrics on supplied inputs |
| [UI](../../../autk-ui/package.json) | None | Generic channels, state, history, request guards and optional DOM controls |
| [Umbrella](../../../autk/package.json) | Re-exported packages | Convenience import for consumers |

The [package validator](../../../.github/scripts/validate-packages.mjs) already checks internal dependencies. Keep UI independent of every Autark package, including Core. A concrete protocol type can be supplied by an application as a type parameter. Do not import Map into UI for a camera adapter or DB into Plot for a compiler. Keep source imports, generated declarations and packed consumers within the same boundary.

## Protocols and their lifetimes

| Information crossing a boundary | Representation | Lifetime and owner |
| --- | --- | --- |
| Feature data | GeoJSON FeatureCollection with Core conventions | App chooses the source and working copies. Preserve feature properties, supported metadata, spatial reference and geometry semantics. |
| Feature identity | Top-level `feature.autkId` and [FeatureIndex](../../../autk-core/src/feature-identity.ts) | Live session. Preserve across reorder, subset and one-to-one enrichment. Newly created entities receive new IDs. |
| Persistent reference | Explicit application key such as borough plus block plus lot and year | Across reloads. App resolves keys after loading. DB row IDs, GeoJSON IDs and session IDs have distinct purposes. |
| Concrete selection | [SelectionData](../../../autk-core/src/event-emitter.ts) with `AutkId` values, plus optional module-specific metadata | IDs belong to a known feature population. The application routes to the correct dataset. |
| Spatial intent | [NamedSelection, Place and Flow](../../../autk-core/src/selection.ts) | Feature places use semantic layer keys, regions use closed lon/lat rings. The app supplies a layout for DB evaluation. |
| Unified filter | [Core filters](GROUP-A-PREDICATES.md) | A tree of session IDs and named attribute conditions. The consumer binds fields and the app chooses population, stage and null policy. |
| Data edits | [Core property edits](GROUP-D-CHANGES.md) | Explicit operations relative to one application-selected base. The app validates freshness and routes changes. |
| Change result | Summary of affected IDs, paths, geometry and membership | Consumers use [local update paths](GROUP-E-APPLICATION.md). The app decides which derived results to invalidate. |

### Collection boundaries

Use the [FeatureCollection contract](../coordination/FEATURE-COLLECTION-CONTRACT.md) for geometry classification and rendering. Preserve null geometry and attributes on the data path. A renderer may skip unsupported geometry while retaining source identities. Keep raster collections and band metadata intact. A raster cell, a chart mark, a mesh component and a DB row are different units. Do not use any of their array offsets as a feature ID.

Use explicit source-to-output relationships for aggregation or splitting. For example, an hourly bar representing three trips needs source provenance or a query for its members. Assigning one trip's ID to the bar would misidentify the other two. Keep [Plot shares](../../../autk-plot/src/plot.ts) when linking compatible grouped marks.

### A boundary example using existing APIs

```ts
import { FeatureIndex } from '@urban-toolkit/autk-core'
import type { FeatureCollection } from 'geojson'

function idsForKeys(data: FeatureCollection, keys: ReadonlySet<string>) {
  const index = new FeatureIndex(data)
  const positions = data.features.flatMap((feature, position) => {
    const key = feature.properties?.buildingKey
    return typeof key === 'string' && keys.has(key) ? [position] : []
  })
  return index.idsAt(positions)
}
```

For a collection ordered C, A, B and keys A, C, this resolves positions 0 and 1, then returns the corresponding session IDs. An independently loaded collection needs its own key resolution. Two modules using the same enriched features can exchange those IDs directly. A DB table still requires a verified matching column.

## Who makes each decision?

| Event | Module reports or applies | Application chooses |
| --- | --- | --- |
| Scatter brush ends | Plot reports selection and extent | Highlight visible records or query the entire source using the extent |
| Computation finishes | Compute returns an enriched collection | Save output, keep a preview or discard a result for an obsolete version |
| A building moves | Core can describe an edit. Map can rebuild a layer. | Recompute joins, affected scenarios or visibility based on dependencies |
| An update fails | The receiving module reports failure and its own state | Retry, reload, keep a draft or revert a view |
| History changes | UI can parse values and cancel obsolete reads | Resolve domain keys, load data and decide which operations to replay |

No central dataset registry, cross-module transaction manager or mandatory event bus is required. Each group must demonstrate a standalone consumer, an explicit application integration and a failure case. Run package validation whenever a public export or dependency changes.
