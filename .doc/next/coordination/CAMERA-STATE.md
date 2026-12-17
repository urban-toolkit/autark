# Camera state in shared URLs

[Coordination index](../02-COORDINATION.md)

## Implemented in Group C

The [UI codec](../../../autk-ui/src/camera-param.ts) accepts all three camera formats. Six numbers represent the target XYZ followed by the eye XYZ. Nine append the up vector. Reading six supplies `[0, 1, 0]` and writing a legacy pose emits nine numbers. The `v1:` prefix introduces a JSON snapshot with projection, orientation, framing, clipping and optional fixed bounds.

The [map adapter](../../../usecases/src/shared/camera-param.ts) validates before calling either camera method. The app owns origin compatibility, synchronization and history. A camera link carries no dataset origin or viewport size. Use history replacement after a completed gesture and suppress camera callbacks during replay.

## Verification

[Camera tests](../../../usecases/test/shadows/scenario-chips-and-camera.test.ts) cover both legacy forms, perspective and orthographic snapshots, invalid projections, clipping, nonfinite vectors and degenerate poses. [URL tests](../../../autk-ui/test/state.test.ts) dispatch both browser events per history step and check for one restore and no extra write.
