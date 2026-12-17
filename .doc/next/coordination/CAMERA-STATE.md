# Camera state in shared URLs

[Coordination index](../02-COORDINATION.md)

Five apps use one [camera codec](../../../usecases/src/shared/camera-param.ts) outside the published packages. Existing links contain a versioned snapshot or a legacy pose with six or nine numbers.

## Proposed change

Document the existing recipe and preserve all three formats together. Evaluate a `cameraParam()` adapter using the [UI codecs](../../../autk-ui/src/codecs.ts). The app owns workspace origin compatibility, synchronization and history behavior.

## Acceptance tests

Restore each format against a compatible workspace. Reject invalid projections, nonfinite coordinates and degenerate camera poses before changing the view. Verify back navigation restores the camera once. See [URL state and controls](../06-WORKSPACE-UI.md#url-state-and-controls).
