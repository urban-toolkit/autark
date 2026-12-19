# D. Collection changes and change summaries

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Applying changes](GROUP-E-APPLICATION.md) · [Write-back example](DATA-FLOW-AND-SYNCHRONIZATION.md#3-return-computed-attributes-to-db)

**Property edits implemented on `feat/collection-changes`.** Core applies an explicit batch to an identified vector collection. Applications retain control of persistence, versioning, undo, and invalidation. [Group E](GROUP-E-APPLICATION.md) compares local update paths for these property edits before geometry and membership changes are introduced.

## Audit

[Core identity](../../../autk-core/src/feature-identity.ts) validates supplied session IDs and can assign missing ones. [Core property reads](../../../autk-core/src/utils-data.ts) support fallback for dotted keys. [Compute output](../../../autk-compute/src/compute-gpgpu.ts) preserves existing compute fields. [Shadows scenarios](../../../usecases/src/shadows/engine/scenarios.ts) add, remove and replace structures by source ID. [Urbane](../../../usecases/src/urbane/app.ts) writes a complete segmented road collection before a new spatial join. These operations have different meanings. The new helper covers property edits to a fixed population. Continue using full snapshots for structural changes.

## Property edit API

The [Core entry point](../../../autk-core/src/index.ts) exports [`applyCollectionChanges`, `PropertyEdit`, and `ChangeSummary`](../../../autk-core/src/collection-changes.ts).

```ts
import { applyCollectionChanges, type PropertyEdit } from '@urban-toolkit/autk-core'

const edits: PropertyEdit[] = [
  { op: 'set', id: buildingId, path: ['compute', 'score'], value: 0.8 },
  { op: 'unset', id: buildingId, path: ['draft'] }
]
const { collection, summary } = applyCollectionChanges(base, edits)
```

Paths are relative to `feature.properties`. The two segments `['compute', 'score']` and the single segment `['compute.score']` mean different keys. A write must never guess between them. Setting null retains the key. Unsetting it removes the key. A property named `autkId` is ordinary data and cannot change the top-level feature identity.

Given B7 with `{ height: 20, compute: { score: 0.4, sun: 3 }, draft: true }`, expect `{ height: 20, compute: { score: 0.8, sun: 3 } }`. Preserve geometry, feature ID, session ID, other features and applicable metadata. The summary contains B7's session ID, both changed paths, no geometry changes and no membership changes.

The summary uses `affectedIds`, `changedProperties`, `geometryChanged`, and `membershipChanged`. Report distinct affected IDs and property paths. Both flags are false for a property-only batch, including changes to properties that drive rendering. See [consumer decisions](GROUP-E-APPLICATION.md#when-to-add-an-api).

### Batch semantics

1. Require unique, enumerable, top-level session IDs on every feature. A read-only lookup validates the base without assigning IDs or advancing the allocator. Reject unknown targets and collections marked as rasters.
2. Each change provides an operation, a session ID, and a path of 1–64 nonempty literal keys. Only `set` carries a value. Values must be finite JSON data with at most 64 container levels. Copy the incoming data so later changes to the draft cannot alter the result. Reject unsafe path segments (`__proto__`, `prototype`, `constructor`), accessors in edit values, and overlapping or duplicate writes to the same feature, including no-ops.
3. Create missing object parents only for sets. A GeoJSON feature with null properties can receive its first property. An existing null property, scalar, or array cannot be traversed. Unsetting a missing key has no effect. Removing the last key leaves the containing object intact.
4. Preserve order, metadata, geometry, and unmodified branches. Share unchanged objects between snapshots. Treat both as immutable. A failed operation leaves the original unchanged and exposes no partial result.
5. Report only effective changes. Compare JSON objects by keys and values and arrays by order. Return the original collection when the complete batch is a no-op. Keep edits explicit instead of comparing entire Compute outputs. `diffProperties` remains a proposal.

### Measurements

The [benchmark](../../../examples/analytical-workflows/benchmark-changes.mjs) compares a validated score edit with a direct rebuild of every feature, properties object, and score container. Both retain geometry. The direct rebuild assumes valid inputs. The test checks equal results and uses one warm-up followed by five runs per case. These are local medians on Node 26.13.0, macOS arm64 with 20,000 synthetic points. Retained heap is approximate and excludes temporary allocations.

| Edits | Apply time | Rebuild time | Apply retained | Rebuild retained | Features copied by Core |
| --- | --- | --- | --- | --- | --- |
| 1 | 1.32 ms | 1.06 ms | 158 KiB | 3,750 KiB | 1 |
| 200 (1%) | 1.17 ms | 1.17 ms | 192 KiB | 3,750 KiB | 200 |
| 20,000 | 13.85 ms | 2.35 ms | 3,740 KiB | 3,750 KiB | 20,000 |

Sparse edits reduced retained memory in this fixture. Validation and indexing still scan the base. A trusted full rebuild was faster when every feature changed. Keep a full replacement path for dense results.

## Later operations

| Operation | Identity and ordering | Additional checks |
| --- | --- | --- |
| Set geometry | Keep the existing ID and position | Validate geometry, coordinate reference and source role. Refresh affected bounds and metadata. |
| Insert | Assign or validate a new ID, append in declared order | Reject collisions. Return assigned IDs for application use. |
| Remove | Retire the targeted ID from this collection | Preserve survivor order. Rebuild indexes and prune stale selections. |
| Replace collection | Use a complete new snapshot | Re-resolve keys when it represents a fresh import. Avoid expensive implicit diffing. |

Raster bands, tiles and relational rows require their own semantics. Keep their current APIs. A full snapshot remains a valid exchange format.

## Verification

[Property edit tests](../../../autk-core/test/collection-changes.test.ts) cover frozen and shared inputs, sparse IDs including zero and the maximum safe integer, missing and null properties, nested and literal dotted paths, invalid payloads, conflicts, no-ops, and failed batches. The [score example](../../../examples/analytical-workflows/03-write.mjs) checks both preview and explicit save against DuckDB.
