# Selection restoration after asynchronous changes

[Coordination index](../02-COORDINATION.md)

A delayed result can overwrite a newer selection when a layer is replaced, a view mounts late or a user navigates through history.

## Proposed change

Keep [linked channels](../../../autk-ui/src/selection.ts) generic. Reuse [Latest](../../../autk-ui/src/latest.ts) to discard stale work and disconnect listeners on disposal. Clear invalid hover and brush state before replay. Resolve saved domain keys only after the new data is available. Keep session IDs out of durable URLs.

## Acceptance tests

Replace a layer under the same name while an earlier pick is pending. Navigate back and forward before the second view mounts. Verify only the current result is applied, missing keys clear, and restoring a selection creates no echo or extra history entry. See the [async workspace plan](../06-WORKSPACE-UI.md#use-the-existing-guards-first).
