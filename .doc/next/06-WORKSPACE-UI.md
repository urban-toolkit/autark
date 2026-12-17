# 6. Keep interactive workspaces consistent during async updates

[Takeaways](AUTARK-TAKEAWAYS.md) · [Coordination](02-COORDINATION.md) · [Next — measurement](07-MEASUREMENT.md)

**Decision.** Keep `autk-ui` framework-independent. Document three separate responsibilities for starting work, scheduling requests and deciding which result can update the screen. Pilot a small queue in Pulse. Handle exclusive workspace access in DB and preserve existing URL formats through optional adapters.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Pulse manages one active bin request and one replaceable pending request | Missing library capability · candidate | Prototype request coalescing in the app. Promote it to UI after identifying a second equivalent consumer. `Latest` already handles stale results. |
| Pulse serializes schema switches across both cities | Missing library capability · candidate | Evaluate exclusive workspace scopes in DB. Pulse's existing queue supplies serialization. |
| Raw queries lack a cancellation option | Missing library capability | Treat cooperative cancellation as a separate DB concern. UI tickets can already prevent stale results from reaching the screen. |
| Apps maintain camera and ring URL codecs | Library usability gap | Start with a supported camera recipe and reusable validation. Apps own legacy wire formats, precision, history and restoration policy. |
| Stale progress, result and cache updates | Application responsibility · failure scenarios | Check guards, teardown and ownership at the consumer boundary. These scenarios guide testing. |

## Where each app spends effort

| Consumer | Existing mechanism | Failure a developer must still prevent |
| --- | --- | --- |
| [TaxiVis](../../usecases/src/taxivis/analysis.ts) | `Latest`, two analyses and optional camera synchronization | A closed analysis updates the other pane or a restored camera creates a new history entry. |
| [Urbane](../../usecases/src/urbane/app.ts) | Busy flags and an impact revision | A proposal edited mid-computation receives an old score. |
| [Pulse](../../usecases/src/urban-pulse/heatmap.ts) | A pending bin per view and a shared DB queue | Too many intermediate heatmaps run, or a city switch changes the active schema during a query. |
| [Chronicles](../../usecases/src/urban-chronicles/data.ts) | `Opening` and guarded reads | Rapid drill-downs create multiple DB instances or late lot shapes replace the current block. |
| [Shadows](../../usecases/src/shadows/ui.ts) | `Latest` and application scenario state | An old computation writes to the new scenario's cache or resets the progress display. |

These are failure cases to test. The presence of a guard is evidence the app handles a concern, and does not establish that the failure currently occurs.

## Use the existing guards first

**Current API example.** [Latest](../../autk-ui/src/latest.ts) invalidates a ticket and aborts its signal on the next start. Guard success, error and finalization. Give each independent panel its own instance.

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

[Pulse's requester](../../usecases/src/urban-pulse/heatmap.ts#L270) provides the reference behavior. Extract its policy only after checking it against another consumer with equally disposable intermediate requests.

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

## URL state and controls

Promote the [camera helper](../../usecases/src/shared/camera-param.ts) as a supported recipe first. An optional adapter could expose `cameraParam()` and `ringParam({ digits, closure })` returning [UI codecs](../../autk-ui/src/codecs.ts). A core-only validator can be imported by the adapter without forcing map or DOM code into the UI entry. A versioned camera pose requires a compatible workspace origin.

- Preserve six- and nine-number cameras and the current versioned format. Validate finite vectors, projection and nondegenerate poses before applying them. Drive history from completed user gestures and avoid republishing restoration events.
- Preserve [TaxiVis' closed query regions](../../usecases/src/taxivis/urlstate.ts), [Pulse's multiple rings](../../usecases/src/urban-pulse/ui.ts) and [Shadows' five-decimal edits](../../usecases/src/shadows/ui.ts). Revalidate after rounding. A collapsed polygon must never silently become an unrestricted analytical query.
- Compare the [shared feedback helper](../../usecases/src/shared/ui.ts) with [DOM controls](../../autk-ui/src/dom.ts) for loading, error and retry behavior. Continue using built-in map tools where supported. Keep proposal and research-specific forms local.

## Implementation roadmap

1. Add delayed promises to [guard tests](../../autk-ui/test/latest.test.ts) and [Pulse tests](../../usecases/test/urban-pulse/urban-pulse-heatmap.test.ts). Include rejection, repeated keys, reentrant requests and disposal.
2. Compare executed query counts, final bin identity and busy transitions with the current requester. Introduce the DB coordinator in a separate pilot that deliberately interleaves two cities and injects a query failure.
3. Capture legacy URL fixtures from all five consumers. Test back/forward, invalid values, restored camera changes and [scenario edits](../../usecases/test/shadows/scenario-chips-and-camera.test.ts).
4. Promote only mechanisms that remove local logic without changing visible behavior. Verify disconnect and cancellation on teardown, and keep the base UI import usable in a headless process.
