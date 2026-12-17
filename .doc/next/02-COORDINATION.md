# 2. Coordination changes

[Takeaways](AUTARK-TAKEAWAYS.md) · [Recurring work](AUTARK-USAGE.md#recurring-work) · [Next — analytical expressions](03-ANALYTICAL-WORKFLOWS.md)

## Planned for 5.1.0

[Session feature identity with `autkId`](coordination/AUTK-ID.md) is planned on `feat/autkId`. Core assigns missing IDs at load. Each consumer resolves them against its own data order. The proposed selection API changes the meaning of numeric values for applications that currently use array positions.

[API and migration example](coordination/AUTK-ID.md#proposed-public-api) · [Package impact](coordination/AUTK-ID.md#package-impact) · [Implementation roadmap](coordination/AUTK-ID.md#implementation-roadmap) · [Use-case impact report](coordination/USECASE-IMPACT.md)

## Other coordination issues

Each issue has its own scope and acceptance tests. Release targets remain open.

| Issue | Packages | What to verify |
| --- | --- | --- |
| [Vector loading and layer inference](coordination/VECTOR-LOADING.md) | Core, DB, map | Direct and DB-backed loads agree on geometry family and coordinates. |
| [Triangulation](coordination/TRIANGULATION.md) | Core, map, compute | Nested and multipart inputs produce consistent geometry coverage. |
| [Building heights](coordination/BUILDING-HEIGHTS.md) | Core, map, compute | Window viewpoints correspond to rendered facades. |
| [Map picking](coordination/MAP-PICKING.md) | Map | Picks and masks follow the correct source feature after skipped geometry. |
| [GeoJSON keys](coordination/DB-KEYS.md) | DB | Import and update apply consistent key validation. |
| [Mesh ownership](coordination/COMPUTE-AGGREGATION.md) | Compute | Invalid geometry references cannot contribute to object zero. |
| [Selection restoration](coordination/SELECTION-RESTORATION.md) | UI, map, plot | Delayed results cannot overwrite newer selections. |
| [Camera state](coordination/CAMERA-STATE.md) | UI, map | Current and legacy camera links restore the same view. |
| [Polygon ring state](coordination/RING-STATE.md) | UI, apps | Existing region links preserve precision, closure and ring boundaries. |
