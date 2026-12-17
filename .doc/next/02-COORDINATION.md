# 2. Coordination changes

[Takeaways](AUTARK-TAKEAWAYS.md) · [Recurring work](AUTARK-USAGE.md#recurring-work) · [Next — analytical expressions](03-ANALYTICAL-WORKFLOWS.md)

## Planned for 5.1.0

[Session feature identity with `autkId`](coordination/AUTK-ID.md) is planned on `feat/autkId`. Core assigns missing IDs at load. Each consumer resolves them against its own data order. The proposed selection API changes the meaning of numeric values for applications that currently use array positions.

[API and migration example](coordination/AUTK-ID.md#proposed-public-api) · [Package impact](coordination/AUTK-ID.md#package-impact) · [Implementation roadmap](coordination/AUTK-ID.md#implementation-roadmap) · [Use-case impact report](coordination/USECASE-IMPACT.md)

## Coordination status

Group A is complete. Map and ComputeRender share Core geometry construction under the [FeatureCollection contract](coordination/FEATURE-COLLECTION-CONTRACT.md). See [implementation details](coordination/TRIANGULATION.md#group-a-implementation), [measurements](coordination/TRIANGULATION.md#measured-performance) and [road junction limitations](coordination/TRIANGULATION.md#shared-road-junctions). Release targets remain open.

Group B covers feature ownership and identity. Its first step is to check existing behavior against each issue's acceptance tests. Group C covers application state and restoration.

| Group | Status | Issue | Packages | What to verify |
| --- | --- | --- | --- | --- |
| A | Complete | [Vector loading and layer inference](coordination/VECTOR-LOADING.md) | Core, DB, map | Direct and DB-backed loads agree on geometry family and coordinates. |
| A | Complete | [Triangulation](coordination/TRIANGULATION.md) | Core, Map, ComputeRender | Shared geometry construction, coverage and feature ownership for every supported layer. |
| A | Complete | [Building heights](coordination/BUILDING-HEIGHTS.md) | Core, map, compute | Window viewpoints correspond to rendered facades. |
| B | Partial | [Map picking](coordination/MAP-PICKING.md) | Map | Picks and masks follow the correct source feature after skipped geometry. |
| B | Pending review | [GeoJSON keys](coordination/DB-KEYS.md) | DB | Import and update apply consistent key validation. |
| B | Partial | [Mesh ownership](coordination/COMPUTE-AGGREGATION.md) | Compute | Invalid geometry references cannot contribute to object zero. |
| C | Pending | [Selection restoration](coordination/SELECTION-RESTORATION.md) | UI, map, plot | Delayed results cannot overwrite newer selections. |
| C | Pending | [Camera state](coordination/CAMERA-STATE.md) | UI, map | Current and legacy camera links restore the same view. |
| C | Pending | [Polygon ring state](coordination/RING-STATE.md) | UI, apps | Existing region links preserve precision, closure and ring boundaries. |
