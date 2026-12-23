import { ComputeRaycast, GpuWorkspace } from '@urban-toolkit/autk-compute';
import type { RunSegment } from './compute-temporal';
import { casterLayer } from './compute-raycast';
import type { ShadowTriangle, ShadowVector } from './geometry';
import shader from './shaders/inverse.wgsl?raw';

/**
 * Inverse Shadow Accrual Maps (Shadow Profiler, Section 5) ported to WebGPU.
 *
 * Traces software rays in WGSL from a planar `z = 0` receiver grid toward the
 * interval's start and end sun directions, collects up to `maxSourceLevels` (`l = 3`
 * default) distinct occluding sources per endpoint, projects hit points forward
 * and backward onto the planar grid into packed 32-bit occupancy bitmasks, and
 * falls back to exact per-slice WGSL ray tracing at grazing solar elevations.
 */

export interface PlanarGridSpec {
    /** Local metric `[xmin, ymin, xmax, ymax]` bounds on the `z = 0` plane. */
    bounds: readonly [number, number, number, number];
    width: number;
    height: number;
}

export interface InverseAccrualOptions {
    /** Bounded distinct source levels collected per endpoint ray (paper default `l = 3`, max 8). */
    maxSourceLevels?: number;
    /** Minimum solar elevation (degrees) below which exact per-slice fallback is used (default `10`). */
    minElevationDegrees?: number;
    /** Whether to automatically switch to exact per-slice WGSL ray tracing at grazing angles (default `true`). */
    allowExactFallback?: boolean;
}

export interface InverseAccrualResult {
    grossMinutes: number[];
    continuousMinutes: number[];
    runSegments: RunSegment[];
    /** Per-source attributed time-weighted area (m²) across the planar grid. */
    sourceContributions: Array<{ sourceId: string; weightedAreaM2: number }>;
    /** True if grazing-angle exact fallback was used instead of bidirectional endpoint projection. */
    usedExactFallback: boolean;
    /** Count of endpoint ray traces that encountered more than `maxSourceLevels` distinct sources. */
    saturatedTraces: number;
}

function normalize(v: ShadowVector): ShadowVector {
    const len = Math.hypot(v[0], v[1], v[2]);
    return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 0];
}

/**
 * Computes Inverse Shadow Accrual on a planar `z = 0` receiver grid using WebGPU.
 */
export async function computeInverseAccrual(
    grid: PlanarGridSpec,
    triangles: readonly ShadowTriangle[],
    sliceDirections: readonly ShadowVector[],
    sampleMinutes: number,
    options: InverseAccrualOptions = {},
): Promise<InverseAccrualResult> {
    const { bounds, width, height } = grid;
    if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
        throw new Error('Planar grid width and height must be positive integers.');
    }
    if (bounds[0] >= bounds[2] || bounds[1] >= bounds[3]) {
        throw new Error('Invalid planar grid bounds.');
    }
    if (!Number.isFinite(sampleMinutes) || sampleMinutes <= 0) {
        throw new Error('Sample duration must be positive.');
    }
    if (!sliceDirections.length) {
        throw new Error('At least one slice direction is required.');
    }

    const maxSourceLevels = Math.max(1, Math.min(8, Math.round(options.maxSourceLevels ?? 3)));
    const minElevDeg = options.minElevationDegrees ?? 10;
    const allowExactFallback = options.allowExactFallback ?? true;

    const totalReceivers = width * height;
    const cellWidth = (bounds[2] - bounds[0]) / width;
    const cellHeight = (bounds[3] - bounds[1]) / height;
    const cellAreaM2 = cellWidth * cellHeight;

    if (!triangles.length) {
        return {
            grossMinutes: new Array<number>(totalReceivers).fill(0),
            continuousMinutes: new Array<number>(totalReceivers).fill(0),
            runSegments: Array.from({ length: totalReceivers }, () => ({
                prefix: 0,
                longest: 0,
                suffix: 0,
                allShadow: false,
            })),
            sourceContributions: [],
            usedExactFallback: false,
            saturatedTraces: 0,
        };
    }

    const normalizedDirs = sliceDirections.map(normalize);
    const minSinElev = Math.sin((minElevDeg * Math.PI) / 180);
    const hasGrazingAngle = normalizedDirs.some((d) => d[2] > 0 && d[2] < minSinElev);
    const usedExactFallback = allowExactFallback && hasGrazingAngle;

    const { layer, sourceName } = casterLayer(triangles);
    const origins = new Float32Array(totalReceivers * 3);
    for (let i = 0; i < totalReceivers; i++) {
        origins[i * 3] = bounds[0] + ((i % width) + 0.5) * cellWidth;
        origins[i * 3 + 1] = bounds[1] + (Math.floor(i / width) + 0.5) * cellHeight;
    }

    const scene = await new ComputeRaycast().prepare({ layers: [layer] });
    try {
        return await GpuWorkspace.run(async (gpu) => {
            const samples = normalizedDirs.length;
            const words = Math.ceil(samples / 32);
            const occupancy = await gpu.zeros(totalReceivers, words, 'u32');
            const sources = await scene.createFeatureCounts(gpu);
            const saturation = await gpu.zeros(1, 1, 'u32');
            const points = await gpu.upload(origins, 3);
            const directions = await gpu.upload(Float32Array.from(normalizedDirs.flat()), 3);

            // Each 32-sample interval has two endpoints. When the sun grazes
            // the horizon, trace each slice directly to avoid projection error.
            for (let start = 0; start < samples; start += 32) {
                const end = Math.min(start + 32, samples);
                const rays = usedExactFallback
                    ? normalizedDirs.slice(start, end)
                    : end - start === 1
                      ? [normalizedDirs[start]]
                      : [normalizedDirs[start], normalizedDirs[end - 1]];
                const gridParams = await gpu.upload(
                    new Float32Array([
                        width,
                        height,
                        bounds[0],
                        bounds[1],
                        cellWidth,
                        cellHeight,
                        start,
                        end,
                        words,
                        +usedExactFallback,
                    ]),
                );
                await sources.addWeighted(
                    {
                        origins: points,
                        sampling: { type: 'directions', directions: rays },
                        query: usedExactFallback
                            ? { type: 'closest' }
                            : { type: 'all', maxHits: maxSourceLevels, distinctBy: 'feature' },
                        minDistance: 1e-5,
                    },
                    {
                        inputs: [points, directions, gridParams],
                        outputs: [occupancy, saturation],
                        maxPerHit: usedExactFallback ? 1 : end - start,
                        body: shader,
                    },
                );
                gpu.release(gridParams);
            }
            const order = await gpu.upload(Uint32Array.from({ length: samples }, (_, i) => i));
            const runs = await gpu.orderedRuns(occupancy, order);
            const [summary, counts, overflow] = await Promise.all([
                gpu.read(runs),
                sources.read(),
                gpu.read(saturation),
            ]);
            const runSegments = Array.from({ length: totalReceivers }, (_, i) => ({
                prefix: summary[i * 4 + 1] * sampleMinutes,
                longest: summary[i * 4 + 2] * sampleMinutes,
                suffix: summary[i * 4 + 3] * sampleMinutes,
                allShadow: summary[i * 4] === samples,
            }));
            return {
                grossMinutes: runSegments.map((_, i) => summary[i * 4] * sampleMinutes),
                continuousMinutes: runSegments.map((s) => s.longest),
                runSegments,
                usedExactFallback,
                saturatedTraces: overflow[0],
                sourceContributions: counts.features
                    .map(({ autkId, value }) => ({
                        sourceId: sourceName(autkId),
                        weightedAreaM2: (value * cellAreaM2) / samples,
                    }))
                    .filter((s) => s.weightedAreaM2 > 0)
                    .sort((a, b) => b.weightedAreaM2 - a.weightedAreaM2 || a.sourceId.localeCompare(b.sourceId)),
            };
        });
    } finally {
        await scene.dispose();
    }
}
