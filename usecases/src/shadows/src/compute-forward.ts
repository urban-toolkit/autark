import { ComputeRender } from '@urban-toolkit/autk-compute';
import { type RunSegment } from './compute-temporal';
import type { ShadowTriangle, ShadowVector } from './geometry';

/**
 * Forward Shadow Accrual Maps (Shadow Profiler, Section 4) ported to WebGPU.
 *
 * Rasterizes `S` sun-direction slices in a single instanced render pass into a
 * bounded `u32` atomic depth volume, then resolves per-receiver gross shadow and
 * `prefix / longest / suffix` continuous run summaries on the GPU.
 * Compute chooses the batch size within the device memory budget.
 */

export interface ForwardAccrualOptions {
    /** Depth-volume width & height in texels per slice (default 512). */
    resolution?: number;
    /** Depth comparison bias in meters (default 0.05). */
    biasMeters?: number;
    /** Optional receiver unit normals for back-facing self-shadowing checks. */
    receiverNormals?: readonly ShadowVector[];
    /** Maximum slices per GPU batch (further capped by device memory limits; default 32). */
    maxSlicesPerBatch?: number;
}

export interface ForwardAccrualResult {
    /** Accumulated shadow minutes per receiver across all slices. */
    grossMinutes: number[];
    /** Longest uninterrupted shadow run (minutes) per receiver across the interval. */
    continuousMinutes: number[];
    /** Associative run summary per receiver (ready for cross-edge stitching in Section 6). */
    runSegments: RunSegment[];
    /** Number of GPU batches executed to stay within WebGPU buffer limits. */
    batchCount: number;
}

function normalize(v: ShadowVector): ShadowVector {
    const len = Math.hypot(v[0], v[1], v[2]);
    return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 0];
}

/**
 * Interpolates `sliceCount` unit sun directions along the great-circle arc between
 * `startDir` and `endDir` using spherical linear interpolation (exact angular spacing).
 */
export function interpolateIntervalDirections(
    startDir: ShadowVector,
    endDir: ShadowVector,
    sliceCount: number,
): ShadowVector[] {
    if (!Number.isSafeInteger(sliceCount) || sliceCount < 1) {
        throw new Error('sliceCount must be a positive integer.');
    }
    const a = normalize(startDir);
    const b = normalize(endDir);
    if (sliceCount === 1) return [a];

    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    const theta = Math.acos(dot);
    if (theta < 1e-6) {
        return Array.from({ length: sliceCount }, () => a);
    }
    const sinTheta = Math.sin(theta);
    return Array.from({ length: sliceCount }, (_, i) => {
        const t = i / (sliceCount - 1);
        const w0 = Math.sin((1 - t) * theta) / sinTheta;
        const w1 = Math.sin(t * theta) / sinTheta;
        return normalize([w0 * a[0] + w1 * b[0], w0 * a[1] + w1 * b[1], w0 * a[2] + w1 * b[2]]);
    });
}

/**
 * Computes Forward Shadow Accrual across `sliceDirections` on WebGPU in batched
 * instanced rasterization passes into a `u32` atomic depth volume.
 */
export async function computeForwardAccrual(
    receivers: readonly ShadowVector[],
    triangles: readonly ShadowTriangle[],
    sliceDirections: readonly ShadowVector[],
    sampleMinutes: number,
    options: ForwardAccrualOptions = {},
): Promise<ForwardAccrualResult> {
    const resolution = options.resolution ?? 512;
    const biasMeters = options.biasMeters ?? 0.05;
    if (!Number.isSafeInteger(resolution) || resolution < 8) throw new Error('Resolution must be an integer >= 8.');
    if (!Number.isFinite(biasMeters) || biasMeters < 0) throw new Error('Depth bias must be finite and non-negative.');
    if (!Number.isFinite(sampleMinutes) || sampleMinutes <= 0) throw new Error('Sample duration must be positive.');
    if (!sliceDirections.length) throw new Error('At least one slice direction is required.');

    const nRec = receivers.length;
    if (!nRec || !triangles.length) {
        const emptySegments: RunSegment[] = receivers.map(() => ({
            prefix: 0,
            longest: 0,
            suffix: 0,
            allShadow: false,
        }));
        return {
            grossMinutes: receivers.map(() => 0),
            continuousMinutes: receivers.map(() => 0),
            runSegments: emptySegments,
            batchCount: 0,
        };
    }

    const input = packDirectionalScene(receivers, triangles, options.receiverNormals);
    const scene = await new ComputeRender().prepare(input);
    try {
        const result = await scene.run({
            sampling: { type: 'directions', directions: sliceDirections },
            resolution,
            biasMeters,
            maxSlicesPerBatch: options.maxSlicesPerBatch,
        });
        return {
            grossMinutes: Array.from(result.count, (n) => n * sampleMinutes),
            continuousMinutes: Array.from(result.longestRun, (n) => n * sampleMinutes),
            runSegments: Array.from(result.count, (count, i) => ({
                prefix: result.prefix[i] * sampleMinutes,
                longest: result.longestRun[i] * sampleMinutes,
                suffix: result.suffix[i] * sampleMinutes,
                allShadow: count === sliceDirections.length,
            })),
            batchCount: result.batchCount,
        };
    } finally {
        await scene.dispose();
    }
}

/** Rebase before converting to f32 so large map coordinates retain local precision. */
export function packDirectionalScene(
    receivers: readonly ShadowVector[],
    triangles: readonly ShadowTriangle[],
    normals?: readonly ShadowVector[],
) {
    const origin = receivers[0] ?? [0, 0, 0];
    const positions = new Float32Array(triangles.length * 9);
    const points = new Float32Array(receivers.length * 3);
    const directions = normals && new Float32Array(normals.length * 3);
    let index = 0;
    for (const triangle of triangles) {
        for (const vertex of triangle.vertices) {
            for (let axis = 0; axis < 3; axis++) positions[index++] = vertex[axis] - origin[axis];
        }
    }
    for (let i = 0; i < receivers.length; i++) {
        for (let axis = 0; axis < 3; axis++) points[i * 3 + axis] = receivers[i][axis] - origin[axis];
        if (normals && directions) directions.set(normals[i], i * 3);
    }
    return { mesh: { positions }, receivers: points, normals: directions };
}
