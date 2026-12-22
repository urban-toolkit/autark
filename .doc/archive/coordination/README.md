> Historical review. Read the [current guide](../../next/02-COORDINATION.md) for the implemented API.

# 2. Coordination changes

[Takeaways](../../next/AUTARK-TAKEAWAYS.md) · [Recurring work](../../next/AUTARK-USAGE.md#recurring-work) · [Next — analytical expressions](../analytical-workflows/README.md)

## Review closed

All nine coordination issues and the first four steps of the [`autkId` roadmap](AUTK-ID.md#implementation-roadmap) are complete and merged into `main`. The next review covers [analytical workflows](../analytical-workflows/README.md).

Core assigns missing session IDs at load. Each consumer resolves them against its own data order. Applications that use array positions for numeric selections must migrate to feature IDs.

[API and migration example](AUTK-ID.md#proposed-public-api) · [Package impact](AUTK-ID.md#package-impact) · [Implementation roadmap](AUTK-ID.md#implementation-roadmap) · [Use-case impact report](USECASE-IMPACT.md)

## Completed work

| Group | Scope | Result |
| --- | --- | --- |
| A | Geometry consistency | Map and ComputeRender share Core geometry under the [FeatureCollection contract](FEATURE-COLLECTION-CONTRACT.md). See [implementation details](TRIANGULATION.md#group-a-implementation) and [measurements](TRIANGULATION.md#measured-performance). |
| B | Feature ownership and identity | Picking, database updates and mesh aggregation preserve the association between geometry and source features. |
| C | Application state and restoration | Shared links restore cameras, regions and selections across navigation and delayed loads. |

## Issue index

| Group | Issue | Packages | What to verify |
| --- | --- | --- | --- |
| A | [Vector loading and layer inference](VECTOR-LOADING.md) | Core, DB, map | Direct and DB-backed loads agree on geometry family and coordinates. |
| A | [Triangulation](TRIANGULATION.md) | Core, Map, ComputeRender | Shared geometry construction, coverage and feature ownership for every supported layer. |
| A | [Building heights](BUILDING-HEIGHTS.md) | Core, map, compute | Window viewpoints correspond to rendered facades. |
| B | [Map picking](MAP-PICKING.md) | Map | Picks and masks follow the correct source feature after skipped geometry. |
| B | [GeoJSON keys](DB-KEYS.md) | DB | Import and update apply consistent key validation. |
| B | [Mesh ownership](COMPUTE-AGGREGATION.md) | Compute | Invalid geometry references cannot contribute to object zero. |
| C | [Selection restoration](SELECTION-RESTORATION.md) | UI, map, plot | Delayed results cannot overwrite newer selections. |
| C | [Camera state](CAMERA-STATE.md) | UI, map | Current and legacy camera links restore the same view. |
| C | [Polygon ring state](RING-STATE.md) | UI, apps | Existing region links preserve precision, closure and ring boundaries. |

## Deferred work

These follow-ups remain open for a future cycle.

| Follow-up | Next action |
| --- | --- |
| [Coordinated 5.1.0 release](AUTK-ID.md#implementation-roadmap) | Complete step 5. Publish migration examples, rerun release checks and verify packed consumers before publishing the packages together. |
| [Building consistency diagnostic](BUILDING-HEIGHTS.md#deferred-building-consistency-diagnostic) | Audit Manhattan for coincident walls across features, duplicate footprints, orphan parts, overlapping volumes and conflicting ownership. Use One Worldwide Plaza and Home Insurance Plaza as regression cases. Flag ambiguous ownership for review. |
| [Road junction refinements](TRIANGULATION.md#shared-road-junctions) | Investigate remaining overlaps on very short segments, shallow forks and intersections where offset edges meet behind a branch. Check coverage and feature ownership in both Map and ComputeRender. |
