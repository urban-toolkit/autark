import type { CameraState } from '@urban-toolkit/autk-core';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { cameraParam, normalizeCameraPose, type CameraPose } from '@urban-toolkit/autk-ui';
export { cameraParam, type CameraPose };

export function readCameraPose(map: AutkMap): CameraState {
    return map.camera.saveState();
}

export function applyCameraPose(map: AutkMap, camera: CameraState | readonly number[]): void {
    const pose = normalizeCameraPose(camera);
    if (!pose) return;
    if ('projection' in pose) map.camera.restoreState(pose);
    else map.camera.resetCamera(pose.slice(6), pose.slice(0, 3), pose.slice(3, 6));
}
