# Feature identity across modules

The [feature identity contract](../../AGENTS.md#feature-identity) applies to applications, built-ins and external algorithms. See the [release summary](../RELEASE-NEXT.md#carry-identity-across-views), [DB guide](../../autk-db/README.md#feature-identity-in-duckdb) and [Compute migration guide](../../autk-compute/README.md#migrating-feature-workflows) for current behavior.

## Regression coverage

- The [WebGPU tests](../../autk-compute/test/vitest/browser/webgpu/algorithms/identity.webgpu.ts) reproduce the pending-request cases below and check typed references in a custom algorithm. Reordering the caller's features during execution now gives the same distances and statistics as the original order.
- The [derived-layer tests](../../autk-db/test/vitest/node/integration/derive-layer.test.ts) cover filtering, ordering, splits, groups, repeated exports and rollback of a join that duplicates an entity.
- The [public TypeScript consumer](../../test/vitest/node/integration/feature-identity-types.test.ts) and [cross-module browser test](../../test/vitest/browser/integration/db-compute-views.webgpu.ts) exercise IDs through DB, Compute, Map and Plot. An independent load restores the selection by a stable key.

## Local measurements

A Node.js 26.13.0 probe loaded 10,000 identified square polygons with a numeric thematic property. A stub replaced GPU layer creation. Each of five fresh processes per version counted ID descriptor inspections on a warm-up load, then timed ten loads with garbage collection before each. The table reports the median of the five process measurements. Each process used the upper middle load time and its peak resident memory.

| Styled polygon load | Original | Shared validation |
| --- | ---: | ---: |
| ID descriptor inspections | 40,000 | 10,000 |
| CPU load time | 15.08 ms | 12.59 ms |
| Peak resident memory | 136.0 MiB | 129.5 MiB |

Fill, border and initial styling now share validation. Later independent updates still validate the current collection. These local measurements exclude GPU rendering.

A separate probe measured the Compute submission snapshot for the same polygon shape and count. The median of nine trials after warm-up was 16.71 ms and 6.71 MiB of additional retained JavaScript heap, measured after garbage collection with the copy still live. The cost depends on geometry and nested properties.

## Original implementation plan

The remaining sections record the original gaps, reproduction steps and acceptance criteria before implementation.

### 1. Fix asynchronous alignment in Compute

Add failing WebGPU tests for the [reproduced cases](#reproduced-compute-bug) first. Use one submission snapshot for attributes, geometry, spatial weights, graph references and output. Test reversal, array replacement and membership changes while a request is pending. Compare by ID against independent expected values. Run this fix before optimizing validation.

Review other asynchronous paths for reads of caller-owned features, neighbor maps and geometry after an `await`. Capture the values actually needed before yielding. If consistency cannot be maintained, reject the operation explicitly. A shallow array copy alone cannot protect nested data.

### 2. Unify identity rules in Core

Use a single numeric ID check for validation, filters, DB edits, Map mesh ownership and Plot provenance. Preserve the difference between assigning missing IDs on intake, requiring existing IDs for edits and checking partial updates without allocating. Keep parsing and operation-specific errors in each owner.

Verify zero, IDs above 32 bits, missing and duplicate IDs, repeated feature references and invalid values. A failed validation must leave the input unchanged. Never silently assign a new ID to repair a missing edit target.

### 3. Consolidate private resolution in Compute

Use one private lookup for feature sets, supplied spatial weights and render samples within a validated snapshot. Keep the rules for unknown neighbors, missing members and absent hits specific to each operation. Reuse the same mechanism across engine and standalone entry points.

Test the same inputs in different orders. Check the published declarations for positional feature references. Do not introduce public `positionOf`, `idAt` or equivalent helpers. Core's public `indexFeatures` should continue to return features by ID.

### 4. Close gaps in extension and GPU APIs

The current [algorithm contract](../../autk-compute/src/algorithms/registry.ts) asks authors to return row offsets and use the row count for a missing reference. [Shortest path](../../autk-compute/src/algorithms/builtin/graph/shortest-path.ts) uses this convention for predecessors. The [ray API](../../autk-compute/src/pipelines/raycast/types.ts) also exposes packed rows and owner slots.

Provide public operations for producing and consuming feature references on the GPU without encoding positions or sentinel values in application code. Keep packing private, preserve full-width identities and retain GPU residency across passes. Migrate built-ins through the same public operations available to external authors.

Verify an external algorithm that returns a predecessor and an external ray aggregation that counts blockers. Both must work with sparse IDs, zero, misses and multiple layers. Point observers must support complete queries by ID, including hit counts and truncation. Keep raw numerical and mesh addressing available for inputs without feature identity.

### 5. Preserve identity through derived views and DB queries

Audit every path that copies data before identification, including [reprojection](../../autk-core/src/reproject-geojson.ts). Preserve its nonmutating behavior. Test that standard module workflows establish identity before creating separate map and chart views. Never infer identity from two independently loaded copies.

The [DB guide](../../autk-db/README.md#feature-identity-in-duckdb) currently instructs SQL authors to carry a reserved column. Provide a public way to express whether a derived query preserves entities or creates new ones. DB should handle the column. Require explicit semantics for ambiguous joins or aggregations. Test filtering, reordering, repeated exports, splits and grouped results.

### 6. Remove redundant validation and lookup work

Measure the [existing validation paths](#where-to-share-implementation) before changing them. Share validated input within a single load, including polygon fill, borders and initial thematic values. Keep independent public calls safe on untrusted inputs. Review repeated lookups in Shadows and Urbane. Reuse an index only while its snapshot remains valid.

Compare validation counts, elapsed time and peak memory separately on representative collections. Show which scans were eliminated. Verify that independent calls still detect stale or invalid data after in-place changes. Avoid a global cache keyed only by collection reference.

### 7. Verify the public contract across modules

Extend the existing [TypeScript consumer](../../test/vitest/node/integration/feature-identity-types.test.ts) and [DB → Compute → Map → Plot workflow](../../test/vitest/browser/integration/db-compute-views.webgpu.ts). Check that plain numbers cannot identify features and that users can pass IDs directly through selections, edits, computed references and grouped marks. Include multipart buildings, filtered-out IDs and independent loads matched by a domain key.

Check the apps, gallery and executable examples for positional joins, manual ID reconstruction, storage-key parsing and casts that bypass validation. For each occurrence, fix the owning API or document why it addresses raw numerical data. Run the affected package, browser and GPU tests and validate built package declarations.

### 8. Publish verified behavior and migration guidance

Update package READMEs and runnable examples as each contract lands. Explain how to migrate affected extensions and saved data. Compare [release notes](../RELEASE-NEXT.md) directly with Autark 5.0.0. Keep proposed APIs out of the release notes. When all checks pass, move completed work into the release summary and update the link in `AGENTS.md`.

**Completion criterion.** A user can implement the full workflow, including an external algorithm, without learning or maintaining any correspondence between a feature and its storage location. The same input entities must receive the same results across supported orderings and asynchronous execution.

## Reproduced Compute bug

I reproduced incorrect results in Chromium with WebGPU when an application reordered the input array after calling `engine.run()` and before awaiting the result. IDs, attributes, geometry and neighbor definitions stayed unchanged. Reordering before submission produced the correct results.

| Calculation | Original order or reordered before submission | Reordered while pending |
| --- | --- | --- |
| Shortest path, distances in ID order | 0, 2, 3, 6 | 0, −1, −1, −1 |
| Moran’s I, supplied neighbors | 0.411765 | −0.764706 |
| Moran’s I, nearest neighbor | 0.882353 | −0.882353 |

[Algorithm execution](../../autk-compute/src/algorithms/execution.ts) copies the feature array and packs attributes before uploading them. After the upload it passes the caller's collection to [spatial weights](../../autk-compute/src/workspace/stdlib/spatial/weights.ts). The graph or coordinates can then follow a different order from the attributes. Decoding against the first order cannot correct the mismatch.

### Reproduce the issue

Use the shared setup and example 102 in [Compute examples](../COMPUTE-EXAMPLES.md#shortest-paths). Replace the call with the following.

```ts
const collection = mark([a])
const pending = engine.run({
  algorithm: 'shortest-path', collection, attributes: ['source'], weights: { neighbors },
})
collection.features.reverse()
const result = await pending
console.log(result.collection.features.map(f => [f.autkId, f.properties!.compute.distance]))
```

For Moran’s I, use IDs 11 through 14, heights 2, 4, 10, 12 and points at X coordinates 0, 1, 8, 10 with Y zero. Swap the two middle features while the calculation is pending. Test both a bidirectional chain with unit weights and no normalization, and `{ k: 1 }`. Giving Compute a separate array restored the original values in both tests.

**Proposed fix.** Use the existing snapshot for attributes, positions, spatial weights, predecessor lookup and result attachment. Add regression tests that compare results by ID before and during reordering. Also test replacing the array and changing membership. A shallow array copy protects order and membership. Editing individual feature objects during execution is a separate concern.

## Where to share implementation

| Operation | Finding and recommendation |
| --- | --- |
| ID allocation and collection validation | [Core](../../autk-core/src/feature-identity.ts) already handles these. Preserve separate policies for loading data, validating partial updates and requiring existing IDs. |
| Individual ID validation | [Filters](../../autk-core/src/predicate.ts), [DB edits](../../autk-db/src/use-cases/patch-properties/use-case.ts), [Map meshes](../../autk-map/src/map.ts) and [Plot provenance](../../autk-plot/src/provenance/model.ts) repeat the numeric rule. Share a Core predicate. Keep format parsing and contextual errors local. |
| ID to row | [Feature sets](../../autk-compute/src/pipelines/gpgpu/feature-sets.ts), [spatial weights](../../autk-compute/src/workspace/stdlib/spatial/weights.ts) and [render sampling](../../autk-compute/src/pipelines/render/render.ts) each build the same lookup. Start with one internal Compute helper scoped to an ordered snapshot. Keep positions out of application APIs. |
| Repeated validation | Reuse validation within one operation. Avoid caching by collection object alone because callers can change its contents in place. |

In a Node probe with 100 identified polygons and stubbed GPU layer creation, Map inspected 300 ID descriptors for a polygon load and 400 with initial thematic styling. Loading buildings inspected 200. Ten separate Core `getFeature` calls inspected 1,000 descriptors. Building one `indexFeatures` lookup and making ten queries inspected 100. These counts measure validation work, not elapsed time.

## What should remain local

DB manages SQL columns and expanded OSM populations. Map resolves one building to many components. Plot tracks all contributors to grouped marks. Compute manages packed GPU owners, graph rows and ray directions. UI can forward selections without a runtime dependency on Core.

Independent copies of unidentified data cannot recover a common identity automatically. For example, reprojection into a different CRS creates a copy. If the original and projected data must link, establish IDs on the original first. For independent loads, match explicit domain keys. Never infer a match from equal positions.
