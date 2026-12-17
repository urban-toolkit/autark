import { custom, type Codec } from './codecs';

/** Serializable v1 fields, structurally compatible with Core's CameraState. */
export interface CameraSnapshot {
    projection: 'perspective' | 'orthographic';
    eye: number[];
    lookAt: number[];
    up: number[];
    direction: [number, number, number];
    framingDistance: number;
    fovyRadians: number;
    near: number;
    far: number;
    orthographicBounds: { left: number; right: number; bottom: number; top: number } | null;
}

type LegacyPose = readonly [number, number, number, number, number, number, number, number, number];
export type CameraPose = LegacyPose | CameraSnapshot;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const vector = (value: unknown): value is number[] =>
    Array.isArray(value) && value.length === 3 && value.every(finite);
const nonzero = (value: number[]) => value.every(finite) && Math.hypot(...value) > 1e-6;

function validAxes([x, y, z]: number[], [a, b, c]: number[]) {
    return nonzero([y * c - z * b, z * a - x * c, x * b - y * a]);
}

function validView(eye: number[], target: number[], up: number[]) {
    return validAxes(eye.map((n, i) => n - target[i]), up);
}

function isSnapshot(input: unknown): input is CameraSnapshot {
    if (!input || typeof input !== 'object') return false;
    const state = input as Partial<CameraSnapshot>;
    if ((state.projection !== 'perspective' && state.projection !== 'orthographic')
        || !vector(state.eye) || !vector(state.lookAt) || !vector(state.up) || !nonzero(state.up)
        || !vector(state.direction) || !nonzero(state.direction)
        || !validAxes(state.direction, state.up)
        || !validView(state.eye, state.lookAt, state.up)
        || !finite(state.framingDistance) || state.framingDistance <= 0
        || !finite(state.fovyRadians) || state.fovyRadians <= 0 || state.fovyRadians >= Math.PI
        || !finite(state.near) || (state.projection === 'perspective' && state.near <= 0)
        || !finite(state.far) || state.far <= state.near) return false;
    const bounds = state.orthographicBounds;
    return bounds === null || Boolean(bounds && finite(bounds.left) && finite(bounds.right)
        && finite(bounds.bottom) && finite(bounds.top) && bounds.left < bounds.right && bounds.bottom < bounds.top);
}

function isLegacy(pose: CameraSnapshot | readonly number[]): pose is readonly number[] {
    return Array.isArray(pose);
}

function decodeLegacy(values: readonly number[]): LegacyPose | null {
    if ((values.length !== 6 && values.length !== 9) || !values.every(finite)) return null;
    const [x, y, z, ex, ey, ez, ux = 0, uy = 1, uz = 0] = values;
    if (!validView([ex, ey, ez], [x, y, z], [ux, uy, uz])) return null;
    return Object.freeze([x, y, z, ex, ey, ez, ux, uy, uz] as const);
}

/** Validate a snapshot or expand a legacy pose before applying it to a camera. */
export function normalizeCameraPose(value: CameraSnapshot | readonly number[]): CameraPose | null {
    return isLegacy(value) ? decodeLegacy(value) : isSnapshot(value) ? value : null;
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
            const pose = normalizeCameraPose(value);
            if (!pose) throw new RangeError('Invalid camera pose');
            return isLegacy(pose) ? pose.join(',') : `v1:${JSON.stringify(pose)}`;
        },
    );
}
