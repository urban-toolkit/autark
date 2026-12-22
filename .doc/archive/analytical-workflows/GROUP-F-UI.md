# F. Optional propagation and synchronization helpers

[Roadmap](README.md) · [Working examples](DATA-FLOW-AND-SYNCHRONIZATION.md)

**Completed on `feat/ui-coordination`.** The existing UI APIs cover the current applications. Add a generic helper only when two applications need the same lifecycle. UI has zero Autark dependencies, including Core. Use generic values and callbacks so a dashboard built with unrelated libraries can use the same helpers.

## Audit

| Existing API | What it guarantees | What an application still does |
| --- | --- | --- |
| [linked](../../../autk-ui/src/coordination/linked.ts) | Synchronous delivery, source exclusion, replay on connect, optional equality, replacement under one key and disconnect | Bind one channel to the intended population. Handle asynchronous results and listener exceptions. |
| [Latest](../../../autk-ui/src/coordination/latest.ts) | Invalidates older tickets and signals cooperative cancellation | Guard every awaited success, error and finalization. Keep independent tasks on separate tickets. |
| [Opening](../../../autk-ui/src/coordination/latest.ts) | Shares a pending open and disposes a resource closed during startup | Own mount and teardown, including external listeners |
| [choices](../../../autk-ui/src/state/choices.ts) and [bindUrl](../../../autk-ui/src/state/url.ts) | Codec-based comparison, batched changes and browser history replay | Choose durable keys, decide push versus replace and reject invalid analytical state before an unrestricted query |
| [Camera](../../../autk-ui/src/state/camera-param.ts) and [region](../../../autk-ui/src/state/regions.ts) codecs | Validate and serialize specific values | Choose workspace origin, geographic precision and topology rules |

A linked channel ignores synchronous echoes during delivery. After an await the delivery is over. A late callback can still publish an obsolete result. A generic channel cannot infer which app changes supersede it.

## Implementation

The [UI recipe](../../../autk-ui/README.md#keep-a-search-panel-current) uses a separate `Latest` guard for each independent read and a `linked` channel for the last accepted result. The [Node test fixture](../../../autk-ui/test/search-panel.node.mjs) accepts an immutable search term. The caller supplies a lookup, error handling and a busy indicator. No Core values, DOM or database are required.

- Starting another request aborts the old signal. Only the current request can publish results, display errors or clear the busy indicator.
- Cancel invalidates pending work and leaves the panel reusable. Dispose also blocks future reads. The application disconnects its own subscribers.
- If a subscriber starts a new read during delivery, the old finalizer leaves the panel busy.
- The [brush example](../../../gallery/src/autk-ui/brush-end-latest.ts) uses this same ticket check for delayed failures. Only current failures reach the status line.

### Which patterns stay local?

- [Pulse](../../../usecases/src/pulse/heatmap.ts) has one running job and one replaceable pending bin plus a separate workspace queue. Latest alone would still start every query. Keep this specialized scheduling in Pulse until another consumer needs the same semantics.
- [TaxiVis](../../../usecases/src/taxivis/navigation.ts) replays the latest workspace during startup. A queue for history, accepted writes or exports must not lose committed actions.
- [Urban Pulse brushes](../../../usecases/src/pulse/ui.ts) and [Shadows edits](../../../usecases/src/shadows/src/ui.ts) serialize domain-specific state. Keep validation of application keys and malformed saved selections with the app. A generic URL codec must never decide to execute a query.
- An application with an existing store can consume Core values and subscribe directly. No UI setup is required.

## Verification

Run `node autk-ui/test/search-panel.node.mjs` after building. The [headless test](../../../autk-ui/test/types.test.ts) runs this fixture against the built package. Deferred promises simulate A, B, A. The first A finishes last, B fails, and only the final A is displayed. The fixture also checks cancellation, disposal, reentrant refresh, late subscribers and busy transitions.

[Linked views](../../../autk-ui/test/linked.test.ts), [opening resources](../../../autk-ui/test/latest.test.ts) and [history](../../../autk-ui/test/state.test.ts) cover replacement during failed replay, reopening after failed setup, and Back and Forward without echo. [TaxiVis navigation](../../../usecases/test/taxivis-navigation.test.ts) and [Pulse heatmap](../../../usecases/test/pulse/urban-pulse-heatmap.test.ts) retain their scheduling tests.

[Package validation](../../../.github/scripts/validate-packages.mjs) rejects UI runtime dependencies and checks published declarations, JS bundles and available source maps for other Autark modules.
