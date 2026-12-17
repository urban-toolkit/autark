# Selection restoration after asynchronous changes

[Coordination index](../02-COORDINATION.md)

## Implemented in Group C

[Linked channels](../../../autk-ui/src/selection.ts) replay the current value to a newly connected view. Applications resolve saved domain keys against loaded data. Session feature IDs stay local to that data load.

[TaxiVis](../../../usecases/src/taxivis/main.ts) subscribes before either map opens. Navigation invalidates pending refreshes and the current [startup request](../../../usecases/src/taxivis/navigation.ts). The next replay reads the latest snapshot and reuses initialized maps. A stale mount cannot activate a pane, focus its canvas or save over history. Disposal invalidates outstanding work and removes listeners.

[Urban Pulse](../../../usecases/src/urban-pulse/ui.ts) clears transient hover and previous brushes before resolving saved pulse keys. A saved filter with no surviving keys clears. An intentionally empty brush remains active. History replay suppresses outgoing map callbacks.

## Verification

- [Map picking](../../../autk-map/test/picking-skipped.test.ts) covers obsolete reads during layer replacement.
- [TaxiVis navigation](../../../usecases/test/taxivis-navigation.test.ts) simulates Back and Forward during a delayed mount and a failure after disposal.
- [Urban Pulse browser tests](../../../usecases/test/browser/urban-pulse-brush-pipeline.browser.ts) reopen selections with reordered data and fresh IDs, remove stale keys and check history length.
