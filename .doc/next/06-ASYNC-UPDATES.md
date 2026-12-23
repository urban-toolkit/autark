# Scheduling asynchronous work

See [workspace changes](../RELEASE-NEXT.md#autk-ui) for the implemented controls. The queue and database scope below are design proposals. Keep these experiments local until the same behavior is useful in multiple applications.

**Open proposal.** Keep `autk-ui` framework-independent. Document three separate responsibilities for starting work, scheduling requests and deciding which result can update the screen. Pilot a small queue in Pulse. Handle exclusive workspace access in DB and preserve existing URL formats through optional adapters.

## Finding ownership

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Pulse manages one active bin request and one replaceable pending request | Missing library capability · candidate | Prototype request coalescing in the app. Promote it to UI after identifying a second equivalent consumer. `Latest` already handles stale results. |
| Pulse serializes schema switches across both cities | Missing library capability · candidate | Evaluate exclusive workspace scopes in DB. Pulse's existing queue supplies serialization. |
| Raw queries lack a cancellation option | Missing library capability | Treat cooperative cancellation as a separate DB concern. UI tickets can already prevent stale results from reaching the screen. |
| Camera and ring URL codecs | Implemented in Group C | UI validates and serializes. Apps choose precision, history and restoration policy. |
| Stale progress, result and cache updates | Application responsibility · failure scenarios | Check guards, teardown and ownership at the consumer boundary. These scenarios guide testing. |

## Where each app spends effort

| Consumer | Existing mechanism | Failure a developer must still prevent |
| --- | --- | --- |
| [TaxiVis](../../usecases/src/taxivis/analysis.ts) | `Latest`, two analyses and optional camera synchronization | A closed analysis updates the other pane or a restored camera creates a new history entry. |
| [Urbane](../../usecases/src/urbane/src/app-scenario.ts) | Separate `Latest` guards for spatial lookups and measurements | A proposal edit invalidates pending results while preserving the original site search. |
| [Pulse](../../usecases/src/pulse/heatmap.ts) | A pending bin per view and a shared DB queue | Too many intermediate heatmaps run, or a city switch changes the active schema during a query. |
| [Chronicles](../../usecases/src/chronicles/data.ts) | `Opening` and guarded reads | Rapid drill-downs create multiple DB instances or late lot shapes replace the current block. |
| [Shadows](../../usecases/src/shadows/src/ui.ts) | `Latest` and application scenario state | An old computation writes to the new scenario's cache or resets the progress display. |

These are failure cases to test. The presence of a guard is evidence the app handles a concern, and does not establish that the failure currently occurs.

## Use the existing guards first

**Current API example.** [Latest](../../autk-ui/src/coordination/latest.ts) invalidates a ticket and aborts its signal on the next start. Guard success, error and finalization. Give each independent panel its own instance.

```ts
import { Latest } from '@urban-toolkit/autk-ui'

export function loader<T>(
  read: (key: string, signal: AbortSignal) => Promise<T>,
  render: (value: T) => void,
  report: (cause: unknown) => void,
  busy: (active: boolean) => void
) {
  const latest = new Latest()
  return {
    async request(key: string) {
      const current = latest.start()
      busy(true)
      try {
        const result = await read(key, current.signal)
        if (current()) render(result)
      } catch (error) {
        if (current()) report(error)
      } finally {
        if (current()) busy(false)
      }
    },
    dispose() { latest.cancel(); busy(false) }
  }
}
```

Capture the key and all inputs before the first await. A fetch can observe the signal. [DB raw queries](../../autk-db/src/use-cases/raw-query/interfaces.ts) have no corresponding option, so obsolete work may still occupy the connection. `Opening` shares a single start and disposes a resource closed during startup. It has a different purpose from coalescing repeated bin requests.

## Proposed scheduling API

[Pulse's requester](../../usecases/src/pulse/heatmap.ts#L270) provides the reference behavior. Extract its policy only after checking it against another consumer with equally disposable intermediate requests.

```ts
interface Requests<K> {
  request(key: K): void
  dispose(): Promise<void>
}
declare function coalesceLatest<K, T>(options: {
  run(key: K, signal: AbortSignal): Promise<T>
  apply(value: T, key: K): void
  error(cause: unknown, key: K): void
  busy(active: boolean): void
}): Requests<K>

type Bin = Readonly<{ city: string; hour: number; revision: number }>
export function setup(options: Parameters<typeof coalesceLatest<Bin, number>>[0]) {
  const queue = coalesceLatest<Bin, number>(options)
  for (const hour of [9, 10, 11]) {
    queue.request({ city: 'nyc', hour, revision: 1 })
  }
  return queue
}
```

| Event | Executing | Pending | Allowed publication |
| --- | --- | --- | --- |
| 09 starts immediately | 09 | Empty | 09 while still current |
| 10 and 11 arrive before 09 settles | 09 | 11 | None from 09, including errors |
| 09 settles | 11 | Empty | 11 only |
| 11 succeeds | Idle | Empty | Apply 11 once and end busy state |

Replace the pending request on every new input. Compare sequence numbers even when the same key repeats. Signal cancellation to cooperative work but wait for settlement before starting its successor. Disposal invalidates callbacks immediately, drops pending work and resolves after active work settles. A queue should never discard writes, history commits or exports.

### DB ownership remains separate

A queue per city cannot protect the DB against the other city. A proposed `db.withWorkspace(name, async scope => ...)` would hold exclusive access from `setWorkspace` through filtered table creation, heatmap execution and raster readback. Make every competing schema-changing operation use the same connection coordinator. A wrapper around only one call site cannot enforce isolation. Restore the previous workspace in a finally block, reject nested acquisition, and ensure failed jobs release the queue. Document that this is scheduling, with no transaction rollback guarantee.


## Validation before promotion

Exercise repeated requests for the same key, delayed failures, reentrancy and disposal. Compare executed query counts and the final visible bin in Pulse. Interleave two cities on one DB connection and inject a query failure. Verify restoration of the original workspace and release of the queue. Preserve legacy links, back and forward navigation, and precision when restoring camera and region state.
