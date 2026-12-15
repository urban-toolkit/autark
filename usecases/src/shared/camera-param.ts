import type { CameraState } from '@urban-toolkit/autk-core';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { custom, type Codec } from '@urban-toolkit/autk-ui';

type LegacyPose = readonly [number, number, number, number, number, number, number, number, number];
export type CameraPose = LegacyPose | CameraState;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const vector = (value: unknown): value is number[] =>
    Array.isArray(value) && value.length === 3 && value.every(finite);
const nonzero = (value: number[]) => Math.hypot(...value) > 1e-6;

function isSnapshot(input: unknown): input is CameraState {
    if (!input || typeof input !== 'object') return false;
    const state = input as Partial<CameraState>;
    if ((state.projection !== 'perspective' && state.projection !== 'orthographic')
        || !vector(state.eye) || !vector(state.lookAt) || !vector(state.up) || !nonzero(state.up)
        || !vector(state.direction) || !nonzero(state.direction)
        || !finite(state.framingDistance) || state.framingDistance <= 0
        || !finite(state.fovyRadians) || state.fovyRadians <= 0 || state.fovyRadians >= Math.PI
        || !finite(state.near) || !finite(state.far) || state.far <= state.near) return false;
    const bounds = state.orthographicBounds;
    return bounds === null || Boolean(bounds && finite(bounds.left) && finite(bounds.right)
        && finite(bounds.bottom) && finite(bounds.top) && bounds.left < bounds.right && bounds.bottom < bounds.top);
}

function isLegacy(pose: CameraState | readonly number[]): pose is readonly number[] {
    return Array.isArray(pose);
}

function decodeLegacy(values: readonly number[]): LegacyPose | null {
    if ((values.length !== 6 && values.length !== 9) || !values.every(finite)) return null;
    const [x, y, z, ex, ey, ez, ux = 0, uy = 1, uz = 0] = values;
    const dx = ex - x, dy = ey - y, dz = ez - z;
    if (!nonzero([dy * uz - dz * uy, dz * ux - dx * uz, dx * uy - dy * ux])) return null;
    return Object.freeze([x, y, z, ex, ey, ez, ux, uy, uz] as const);
}

export function readCameraPose(map: AutkMap): CameraState {
    return map.camera.saveState();
}

export function applyCameraPose(map: AutkMap, camera: CameraState | readonly number[]): void {
    if (!isLegacy(camera)) {
        map.camera.restoreState(camera);
        return;
    }
    const pose = decodeLegacy(camera);
    if (pose) map.camera.resetCamera(pose.slice(6), pose.slice(0, 3), pose.slice(3, 6));
}

/** Stores a versioned camera snapshot and accepts existing six- and nine-number links. */
export function cameraParam(): Codec<CameraPose | null> {
    return custom<CameraPose | null>(
        (raw) => {
            if (!raw) return null;
            if (raw.startsWith('v1:')) {
                try {
                    const state: unknown = JSON.parse(raw.slice(3));
                    return isSnapshot(state) ? state : null;
                } catch {
                    return null;
                }
            }
            const parts = raw.split(',');
            return parts.some((part) => !part.trim()) ? null : decodeLegacy(parts.map(Number));
        },
        (value) => {
            if (value === null) return null;
            if (isLegacy(value)) {
                const pose = decodeLegacy(value);
                if (pose) return pose.join(',');
            } else if (isSnapshot(value)) {
                return `v1:${JSON.stringify(value)}`;
            }
            throw new RangeError('Invalid camera pose');
        },
    );
}
