# E. Apply changes efficiently in each module

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Core change proposal](GROUP-D-CHANGES.md) · [Recovery examples](DATA-FLOW-AND-SYNCHRONIZATION.md)

**Implemented for property edits on `feat/incremental-updates`.** The application chooses what to refresh and when to persist. The only new public entry point is [DB property editing](../../../autk-db/src/use-cases/patch-properties/use-case.ts). See the [executable comparison](../../../examples/analytical-workflows/03-write.mjs).

```ts
const { collection: preview, summary } = applyCollectionChanges(base, changes)
if (save && summary.affectedIds.length) {
  const { matched, changed } = await db.patchProperties({ tableName: 'buildings', changes })
  // Reload and verify the authoritative snapshot before announcing success.
}
```

### Complete-row alternative

Assume an application owns the full, up-to-date building collection, has validated unique domain keys and is submitting one complete feature per affected ID. The following is a consumer sketch. It deliberately uses a complete collection for display.

```ts
await db.updateTable({
  tableName: 'buildings', idColumn: 'properties.buildingKey',
  strategy: 'update', data: completeChangedFeatures
})
const refreshed = await db.getLayer('buildings')
// The application validates the vector result and verifies the saved keys.
if (!isVectorFeatureCollection(refreshed)) throw new Error('Expected vector data')
map.updateThematic('buildings', {
  collection: refreshed, property: 'properties.compute.score'
})
plot.updateCollection(refreshed)
```

Use [Group D’s summary](GROUP-D-CHANGES.md#property-edit-api) to collect complete changed features from the new snapshot. Skip persistence for a no-op batch. Only take this path for unchanged geometry and a compatible plot. Validate the selected records after reloading, including any unchanged fields. A fulfilled write promise alone does not prove all keys matched. If identity is ambiguous, stop before writing. Keep inserts, deletes and unsupported table kinds out of this adapter.

### When to add an API

**DB.** A complete feature from an older snapshot can silently revert newer geometry or unrelated attributes. `patchProperties` reads targeted JSON within a dedicated transaction, applies Core validation, writes only changed rows and returns distinct matched and changed counts. Stored IDs must belong to the current table and session. Resolve durable keys after reload. The app still handles conflicts on the edited fields. See [DB constraints](../../../autk-db/REFERENCE.md).

**Map.** `updateThematic` needs a complete collection. One new extreme can affect every color. The renderer updates aligned values and validity for sprites and triangles, or packed visible state for lines. Geometry, picking and border buffers stay intact unless independently dirty. No sparse GPU ranges are assumed. Reload geometry when a property drives mesh construction.

**Plot.** Start with `updateCollection`. Updating one source value can move a histogram bucket or change every rank. Treat custom transforms as depending on the whole input unless they declare otherwise. Verify retained selections and shares after a failed and successful update.

**Compute.** A result for object A observed from viewpoint B is a measurement on B. Use an application-defined reduction before mapping it to A. For row-local scores, compare a subset dispatch with a full run. Never assume this optimization is valid for visibility or normalization across the full scene.

## Regression coverage

- Extend [property updates](../../../autk-db/test/update-layer-by-property.test.ts) and [identity round trips](../../../autk-db/test/feature-identity.test.ts) for unrelated property survival, missing and ambiguous keys, conflicting IDs and failed batches. Test vector and non-layer behavior independently.
- Extend [Map updates](../../../autk-map/test/on-demand-rendering.test.ts), [Plot replacement](../../../autk-plot/test/feature-identity.browser.ts) and [Compute ownership](../../../autk-compute/test/render-mesh.test.ts) with reordered, multipart and skipped records. Test one update that changes the global range.

## Measurements

Run `node --expose-gc examples/analytical-workflows/benchmark-updates.mjs` after building. One local Node 26.13 run on 1,000 points used one warm-up and three measured writes per method. The median covers the DB call. Each keyed update sends complete changed rows. Each patch sends edits for the same keys. The benchmark alternates scores and checks all reloaded features against Core after each write.

| Rows changed by each method | Complete / patch ms | Complete / patch heap growth KiB | Complete / patch JSON bytes | Full / subset Compute input bytes |
|---:|---:|---:|---:|---:|
| 1 | 12.57 / 3.44 | 427 / 148 | 194 / 58 | 8,000 / 8 |
| 10 | 8.88 / 2.90 | 413 / 190 | 1,571 / 571 | 8,000 / 80 |
| 1,000 | 11.84 / 7.65 | 943 / 4,530 | 162,491 / 58,891 | 8,000 / 8,000 |

Heap growth after a forced pre-run GC approximates JS allocation and excludes WASM memory. Dense patches consumed more JS heap. JSON sizes describe application inputs. The separate [Chrome WebGPU test](../../../examples/analytical-workflows/volume.browser.ts) counts actual input buffer data for two float32 columns and compares every output after reversing subset results. These numbers do not establish a GPU latency improvement or a general crossover threshold.
