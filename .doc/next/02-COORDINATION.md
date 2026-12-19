# 2. Coordination changes

[Takeaways](AUTARK-TAKEAWAYS.md) · [Recurring work](AUTARK-USAGE.md#recurring-work) · [Next — analytical expressions](03-ANALYTICAL-WORKFLOWS.md)

## Review closed

All nine coordination issues and the first four steps of the [`autkId` roadmap](coordination/AUTK-ID.md#implementation-roadmap) are complete and merged into `main`. The next review covers [analytical workflows](03-ANALYTICAL-WORKFLOWS.md).

Core assigns missing session IDs at load. Each consumer resolves them against its own data order. Applications that use array positions for numeric selections must migrate to feature IDs.

[API and migration example](coordination/AUTK-ID.md#proposed-public-api) · [Package impact](coordination/AUTK-ID.md#package-impact) · [Implementation roadmap](coordination/AUTK-ID.md#implementation-roadmap) · [Use-case impact report](coordination/USECASE-IMPACT.md)

## Completed work

| Group | Scope | Result |
| --- | --- | --- |
| A | Geometry consistency | Map and ComputeRender share Core geometry under the [FeatureCollection contract](coordination/FEATURE-COLLECTION-CONTRACT.md). See [implementation details](coordination/TRIANGULATION.md#group-a-implementation) and [measurements](coordination/TRIANGULATION.md#measured-performance). |
| B | Feature ownership and identity | Picking, database updates and mesh aggregation preserve the association between geometry and source features. |
| C | Application state and restoration | Shared links restore cameras, regions and selections across navigation and delayed loads. |

## Issue index

| Group | Issue | Packages | What to verify |
| --- | --- | --- | --- |
| A | [Vector loading and layer inference](coordination/VECTOR-LOADING.md) | Core, DB, map | Direct and DB-backed loads agree on geometry family and coordinates. |
| A | [Triangulation](coordination/TRIANGULATION.md) | Core, Map, ComputeRender | Shared geometry construction, coverage and feature ownership for every supported layer. |
| A | [Building heights](coordination/BUILDING-HEIGHTS.md) | Core, map, compute | Window viewpoints correspond to rendered facades. |
| B | [Map picking](coordination/MAP-PICKING.md) | Map | Picks and masks follow the correct source feature after skipped geometry. |
| B | [GeoJSON keys](coordination/DB-KEYS.md) | DB | Import and update apply consistent key validation. |
| B | [Mesh ownership](coordination/COMPUTE-AGGREGATION.md) | Compute | Invalid geometry references cannot contribute to object zero. |
| C | [Selection restoration](coordination/SELECTION-RESTORATION.md) | UI, map, plot | Delayed results cannot overwrite newer selections. |
| C | [Camera state](coordination/CAMERA-STATE.md) | UI, map | Current and legacy camera links restore the same view. |
| C | [Polygon ring state](coordination/RING-STATE.md) | UI, apps | Existing region links preserve precision, closure and ring boundaries. |

## Deferred work

These follow-ups remain open for a future cycle.

| Follow-up | Next action |
| --- | --- |
| [Coordinated 5.1.0 release](coordination/AUTK-ID.md#implementation-roadmap) | Complete step 5. Publish migration examples, rerun release checks and verify packed consumers before publishing the packages together. |
| [Building consistency diagnostic](coordination/BUILDING-HEIGHTS.md#deferred-building-consistency-diagnostic) | Audit Manhattan for coincident walls across features, duplicate footprints, orphan parts, overlapping volumes and conflicting ownership. Use One Worldwide Plaza and Home Insurance Plaza as regression cases. Flag ambiguous ownership for review. |
| [Road junction refinements](coordination/TRIANGULATION.md#shared-road-junctions) | Investigate remaining overlaps on very short segments, shallow forks and intersections where offset edges meet behind a branch. Check coverage and feature ownership in both Map and ComputeRender. |
