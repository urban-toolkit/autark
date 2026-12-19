# Application-controlled data flow and synchronization

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Module boundaries](MODULE-INTEROPERABILITY.md) · [Integration tests](GROUP-G-INTEGRATION.md)

A collection returned by `getLayer` is a working representation. Editing that representation does not issue a DB write. A map may retain triangulated geometry, a plot may retain transformed rows and Compute may have returned a new collection. Each update must be explicit. The examples below use current API methods unless labeled proposed. Table and field names are illustrative.

## 1. Link a map and plot without a database

Both views use the same enriched features, possibly reordered. The application mounts a channel and forwards only selection changes. UI is optional. An application can wire the two callbacks directly instead.

```ts
import type { AutkId } from '@urban-toolkit/autk-core'
import { linked } from '@urban-toolkit/autk-ui'

function linkViews(showMap: (ids: readonly AutkId[]) => void,
                   showPlot: (ids: readonly AutkId[]) => void) {
  const ids = linked<readonly AutkId[]>({ initial: [] })
  const offMap = ids.connect('map', showMap)
  const offPlot = ids.connect('plot', showPlot)
  return {
    fromMap: (value: readonly AutkId[]) => ids.publish([...value], 'map'),
    fromPlot: (value: readonly AutkId[]) => ids.publish([...value], 'plot'),
    dispose() { offMap(); offPlot() }
  }
}
```

Pass `ids => map.setSelection('lots', ids)` and `ids => plot.setSelection(ids)`. Route the event's `selection` into the matching source callback. This example deliberately handles highlighting only. Both initial callbacks clear highlights. Use `replay: false` if initial state already belongs to the views. The application must also detach its own event listeners. For weighted grouped marks preserve shares when forwarding to another compatible plot.

## 2. Query a complete table from a sampled plot

Chronicles shows up to 4,000 lots. Suppose the visible rectangle includes A and C, and unplotted F is also inside.

| Application intent | What travels | Expected answer |
| --- | --- | --- |
| Highlight the marked features | Session IDs for A and C | A, C |
| Select every matching lot in this year and area | Bounds and logical field names plus application scope | A, C, F |
| Show blocks containing any match | Same bounds, then distinct parent IDs | Parent histories, with the measure defined by the app |

Capture the brush in data units before starting a query. Bind fields in the app, compile the condition in DB and read stable keys. Resolve keys against the **current** map collection. A key absent from the map can still count in the DB result. Keep a cleared brush distinct from an active brush with zero hits. See [Group C](GROUP-C-SELECTIONS.md).

For a shared session, a validated ID leaf can restrict `getLayer` to the visible matches. For a full-source brush, pass the attribute expression through `parseFilter` and supply the result as `getLayer(name, { filter })`. With different sessions, resolve domain keys first. See [DB filtering](GROUP-B-SQL.md#unified-filtering-in-getlayer).

This existing UI pattern drops stale reads even when the backend cannot abort a query.

```ts
import { Latest } from '@urban-toolkit/autk-ui'

function reader<Q, R>(read: (q: Q, signal: AbortSignal) => Promise<R>,
                      show: (r: R) => void, fail: (e: unknown) => void) {
  const requests = new Latest()
  return {
    async refresh(snapshot: Q) {
      const current = requests.start()
      try {
        const result = await read(snapshot, current.signal)
        if (current()) show(result)
      } catch (error) {
        if (current()) fail(error)
      }
    },
    invalidate() { requests.cancel() }
  }
}
```

Use immutable request inputs. Invalidate on source replacement, clear and disposal. Guard busy-state finalization using the same ticket. A newer request can suppress a stale result without stopping an SQL statement already executing. Do not use this approach to drop accepted writes.

## 3. Return computed attributes to DB

[ComputeGpgpu](../../../autk-compute/src/compute-gpgpu.ts) returns features enriched under `properties.compute`. [ComputeRender](../../../autk-compute/src/compute-render.ts) annotates the viewpoint collection. A visibility value for a viewpoint belongs to that viewpoint unless the app explicitly maps it to a building.

Suppose a buildings collection is authoritative in DB. One feature has `buildingKey = 'B7'`, a height of 20 and a score of 0.4. Compute produces a score of 0.8. The app chooses between a temporary preview and saving the score.

1. Capture the source version, keys and relevant input fields. Run Compute on that snapshot. If the source changed, discard the obsolete read or ask the application to reconcile it.
2. For preview, keep the derived collection in application state. Update the thematic map and plot explicitly. Leave the source table unchanged.
3. For persistence, serialize the operation with other writes to the same source. Check the expected version inside that serialized section. Resolve B7 to exactly one stored record and preserve its geometry and unrelated properties.
4. Use the [property adapter](GROUP-E-APPLICATION.md) with the stored session ID. Verify the saved keys and values. Advance the application's committed version and refresh dependent consumers.

```ts
await db.patchProperties({
  tableName: 'buildings',
  changes: [{ op: 'set', id: storedId, path: ['compute', 'score'], value: 0.8 }]
})
```

**Critical distinction.** [Vector update SQL](../../../autk-db/src/use-cases/update-table/queries.ts) sets both geometry and properties for matches. Sending only a score could erase an address or overwrite geometry. A missing match is not inserted on this path. [Non-layer updates](../../../autk-db/src/use-cases/update-table/use-case.ts) delete matching rows and insert staged rows, including new keys. Neither operation is a general property patch. A full `replace` has different scope again. Never replace a complete table with a filtered subset unless that is the intended result.

```ts
// Current display APIs. refreshed contains the complete loaded population.
map.updateThematic('buildings', {
  collection: refreshed, property: 'properties.compute.score'
})
plot.updateCollection(refreshed)
```

Use these calls only when the layer and plot support the corresponding records and fields. A thematic update assumes unchanged geometry. If DB commits and the plot fails, record that the plot is stale and rebuild it from the committed data. Repeating the DB write merely to retry a redraw is unsafe.

## 4. Edit a scenario without changing the baseline

Shadows removes a building and adds a proposal. The application retains the original collection and gives the proposal a fresh identity. Geometry changes invalidate scene acceleration data, shadow rasters and attribution. Recompute the scenario and compare results with the matching baseline. Closing the preview discards the draft. Saving requires an explicit application policy for a separate scenario or a committed edit.

| Change | Candidate refresh | What can remain valid |
| --- | --- | --- |
| Hover or highlight | Map and Plot selection | Database and measurements |
| Score value | Thematic values, relevant transforms and score-dependent predicates | Mesh if the property does not drive geometry |
| Building height or shape | Mesh, picking, affected spatial queries and exposure | Unrelated datasets |
| Remove or insert | Feature indexes, membership, provenance, affected views and analyses | Independent scenarios |
| Raster display threshold | Display band | Raw values and ROI statistics |
| Source version or workspace switch | Cancel stale reads and re-resolve keys | Only caches whose full input identity still matches |

The application defines these dependencies. A property named `height` can alter a mesh even when GeoJSON coordinates are unchanged. A structural change summary alone cannot prove that a rendering optimization is correct.

## Failure and recovery scenarios

| Failure | Expected application behavior |
| --- | --- |
| DB rejects a batch | Keep the prior committed version. Preserve the draft and surface the error. Re-read if write status is uncertain. |
| Source changes while a score is pending | Reject or recompute against the new version. No stale result may overwrite it. |
| DB commits but a view fails | Retry only that view from the committed snapshot. |
| A second city requests the same DB connection | Serialize the entire workspace-dependent sequence. Pulse already [queues these steps](../../../usecases/src/urban-pulse/heatmap.ts). |
| A view closes mid-request | Disconnect, invalidate and release the resource. Accepted writes need a separate completion policy. |

An application version is an example of a coordination mechanism. It supplies no cross-process concurrency guarantee. A multi-writer database would require appropriate database-level conflict checks.
