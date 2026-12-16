# 2. Remove repeated identity and coordination code

[Takeaways](AUTARK-TAKEAWAYS.md) · [Recurring work](AUTARK-USAGE.md#recurring-work) · [Next — analytical expressions](03-ANALYTICAL-WORKFLOWS.md)

**Decision.** Start with an immutable, collection-specific index in `autk-core`. Keep the numeric interfaces of map and plot intact. Publish a recipe for joining that index to `autk-ui`. Evaluate camera and ring codecs separately because their compatibility requirements differ.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Apps repeatedly translate between stable keys and renderer positions | Missing library capability | Prototype a reusable index in `autk-core`. Numeric map and plot positions follow their current contracts. |
| Duplicate keys can silently overwrite earlier entries in Pulse's lookup | Application implementation issue · edge case | Validate the collection in Pulse today. Preserve its key semantics when piloting the core index. The study did not measure duplicate keys in the shipped data. |
| All five apps depend on one shared camera codec outside the packages | Library usability gap | Support the existing recipe and its legacy URL formats. App code owns dataset origins, synchronization and history behavior. |
| Each app chooses its identifiers and their lifetime | Application responsibility | Keep dataset namespaces, composite keys and revision policies with the consumer. |

## Why the same selection can move to another object

Suppose a map holds `[nyc:7, sf:7]` and a similarity result holds `[sf:7, nyc:7]`. Highlighting position zero in both views highlights different cities. After a filter hides the selected result, the correct highlight is empty even though the selected key may still be meaningful on the map. Reusing an old numeric array can produce a plausible but incorrect answer.

| Existing implementation | Key and lifetime | What the package can absorb |
| --- | --- | --- |
| [TaxiVis](../../usecases/src/taxivis/main.ts#L85) | Neighborhood code shared by original and projected geometry | Detect duplicate or missing codes and look up positions. The app still checks agreement between the two inputs. |
| [Urbane](../../usecases/src/urbane/app.ts#L262) | Building ID across subsets, road ID within a segmented dataset | Reverse lookups against the right collection. Rebuild when segmentation changes. |
| [Pulse](../../usecases/src/urban-pulse/selection.ts#L10) | City-qualified pulse key within one map or plot | Replace both conversion loops and their private maps. |
| [Chronicles](../../usecases/src/urban-chronicles/matrix.ts#L70) | Source row ID, with the observation year tracked separately | Index original rows. A sorted or paged mark still maps through transform provenance. |
| [Shadows](../../usecases/src/shadows/map.ts#L145) | Building source ID before and after a scenario edit | Replace linear searches and report which keys disappeared. |

### Current API example

The public [linked channel](../../autk-ui/src/selection.ts) already propagates a typed value, suppresses synchronous echoes and returns a disconnect callback. This consumer supplies its own translation and assumes unique keys.

```ts
import { linked } from '@urban-toolkit/autk-ui'
import type { AutkPlot } from '@urban-toolkit/autk-plot'

export const selected = linked<readonly string[]>({ initial: [] })

export function attachPlot(source: symbol, plot: AutkPlot, keys: readonly string[]) {
  const positions = new Map(keys.map((key, i) => [key, i]))
  return selected.connect(source, ids => {
    plot.setSelection(ids.flatMap(id => {
      const i = positions.get(id)
      return i === undefined ? [] : [i]
    }))
  })
}
```

Give each view its own symbol. When a user changes the plot, call `selected.publish(keysFromHit, source)` with that same symbol to skip the originating view. Disconnect before replacing the source collection.

A naive `Map` constructor silently keeps the last position for a duplicate. An `if (i)` check would also lose position zero. Those details are useful first tests for extraction.

## Proposed core API

```ts
type Key = string | number
interface FeatureIndex<K extends Key> {
  readonly size: number
  keyAt(position: number): K | undefined
  indexOf(key: K): number | undefined
  indicesOf(keys: Iterable<K>): { indices: number[]; missing: K[] }
}
declare function featureIndex<T, K extends Key>(
  rows: readonly T[], keyOf: (row: T) => K
): FeatureIndex<K>

const hits = featureIndex([{ id: 'sf:7' }, { id: 'nyc:7' }], row => row.id)
export const highlight = hits.indicesOf(['nyc:7', 'nyc:9'])
// Expected result is { indices: [1], missing: ['nyc:9'] }.
```

**Contract.** Snapshot the keys once. Reject duplicate keys, empty strings and nonfinite numbers with the offending offsets. Keep numeric zero distinct from the string `"0"`. Preserve request order and multiplicity in each output array. Return `undefined` for an invalid position. The caller chooses whether repeated requests should be deduplicated and whether absent keys remain in the saved state.

Construction costs one pass and additional storage proportional to the collection size. For a single lookup in a small, short-lived collection, a scan may be cheaper. Do not index an entire Parquet history to support one page of lots. Rebuild when the underlying input order or key values change. Sorting rendered marks alone should preserve the source index.

### How it fits existing APIs

1. Read a hit against the index belonging to the collection that produced the event. Translate it immediately, before any asynchronous work.
2. Publish the stable key through `linked`. The receiving view resolves it against its own current index. On replacement, disconnect the previous listener and reconnect with replay enabled.
3. Preserve [plot provenance](../../autk-plot/src/index.ts) for grouped marks and selection shares. A one-to-many aggregate requires a relation, beyond the scope of this unique-key lookup.
4. Save keys with dataset identity and revision. A removed building or off-page row can have no current position. Let the application distinguish those cases.

## Which other helpers merit promotion?

The [camera codec](../../usecases/src/shared/camera-param.ts) has five consumers and one implementation. Keep its versioned snapshot and legacy six- and nine-number parsing together. The [massing helper](../../usecases/src/shared/building-massing.ts) has two consumers but combines geometry rules and DOM construction. Extract only the shared [height semantics](07-MEASUREMENT.md) first. The three ring encodings require a [compatibility plan](06-WORKSPACE-UI.md) before sharing a wire format.

## Implementation roadmap

1. **Characterize the adapters.** Add reordered, missing, duplicate, first-position and mixed-type fixtures alongside [Pulse selection tests](../../usecases/test/urban-pulse/urban-pulse-selection.test.ts). Include the current last-duplicate behavior so the change is explicit.
2. **Prototype in core.** Implement the index without dependencies on GeoJSON, DOM or map. Test generator inputs for key batches, out-of-range positions, empty collections and stable snapshots after mutations. Check all core consumers and package declarations.
3. **Pilot independently.** Preserve the Pulse lookup facade while replacing its internals. Compare returned IDs on the rank plot and similarity plot. Then try the same primitive on the [paged matrix](../../usecases/test/browser/urban-chronicles-matrix.browser.ts) and verify row actions after sorting.
4. **Evaluate adoption.** Measure construction time, repeated lookup time and retained memory against the current app implementations. Count removed conversion functions. If composite or duplicate identities dominate a use case, retain its existing relation model and avoid weakening uniqueness globally.
