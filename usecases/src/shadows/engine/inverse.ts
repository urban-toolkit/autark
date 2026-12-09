/// <reference types="@webgpu/types" />
import { stitchTwoSegments, type RunSegment } from './direction-graph';
import type { ShadowTriangle, ShadowVector } from './reference';
import shader from '../shaders/inverse.wgsl?raw';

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
            runSegments: Array.from({ length: totalReceivers }, () => ({ prefix: 0, longest: 0, suffix: 0, allShadow: false })),
            sourceContributions: [],
            usedExactFallback: false,
            saturatedTraces: 0,
        };
    }

    const normalizedDirs = sliceDirections.map(normalize);
    const minSinElev = Math.sin((minElevDeg * Math.PI) / 180);
    const hasGrazingAngle = normalizedDirs.some((d) => d[2] > 0 && d[2] < minSinElev);
    const usedExactFallback = allowExactFallback && hasGrazingAngle;

    // Assign stable contiguous 0-based indices to distinct sourceIds.
    const sourceIds: string[] = [];
    const sourceIndexMap = new Map<string, number>();
    for (const tri of triangles) {
        if (!sourceIndexMap.has(tri.sourceId)) {
            sourceIndexMap.set(tri.sourceId, sourceIds.length);
            sourceIds.push(tri.sourceId);
        }
    }

    // Pack triangles: 12 floats (48 bytes) per Triangle struct.
    const triData = new Float32Array(triangles.length * 12);
    for (let i = 0; i < triangles.length; i++) {
        const tri = triangles[i];
        const srcIdx = sourceIndexMap.get(tri.sourceId)!;
        const base = i * 12;
        triData[base + 0] = tri.vertices[0][0]; triData[base + 1] = tri.vertices[0][1]; triData[base + 2] = tri.vertices[0][2]; triData[base + 3] = srcIdx;
        triData[base + 4] = tri.vertices[1][0]; triData[base + 5] = tri.vertices[1][1]; triData[base + 6] = tri.vertices[1][2]; triData[base + 7] = 0;
        triData[base + 8] = tri.vertices[2][0]; triData[base + 9] = tri.vertices[2][1]; triData[base + 10] = tri.vertices[2][2]; triData[base + 11] = 0;
    }

    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter unavailable.');
    const device = await adapter.requestDevice();

    const buffers: GPUBuffer[] = [];
    try {
        device.pushErrorScope('out-of-memory');
        device.pushErrorScope('validation');

        const makeBuffer = (data: ArrayBufferView, usage: GPUBufferUsageFlags) => {
            const buf = device.createBuffer({ size: Math.max(4, data.byteLength), usage, mappedAtCreation: true });
            new Uint8Array(buf.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
            buf.unmap();
            buffers.push(buf);
            return buf;
        };

        const triBuffer = makeBuffer(triData, GPUBufferUsage.STORAGE);
        const occBytes = totalReceivers * 4;
        const srcBytes = Math.max(4, sourceIds.length * 4);
        const outBytes = totalReceivers * 16;

        const occBuffer = device.createBuffer({ size: occBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        const srcCountBuffer = device.createBuffer({ size: srcBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        const srcStaging = device.createBuffer({ size: srcBytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const satBuffer = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        const satStaging = device.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const outBuffer = device.createBuffer({ size: outBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
        const outStaging = device.createBuffer({ size: outBytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        buffers.push(occBuffer, srcCountBuffer, srcStaging, satBuffer, satStaging, outBuffer, outStaging);

        const module = device.createShaderModule({ code: shader });
        const projectPipeline = device.createComputePipeline({
            layout: 'auto',
            compute: { module, entryPoint: usedExactFallback ? 'exactSliceMain' : 'inverseProjectMain' },
        });
        const resolvePipeline = device.createComputePipeline({
            layout: 'auto',
            compute: { module, entryPoint: 'resolveBitsMain' },
        });

        // Process in batches of up to 32 slices (fits cleanly in u32 bitmasks).
        const batchSize = 32;
        const grossMinutes = new Array<number>(totalReceivers).fill(0);
        let stitched: RunSegment[] | null = null;
        let totalSaturated = 0;
        const sourceTotals = new Float64Array(sourceIds.length);
        const zeroOcc = new Uint32Array(totalReceivers);
        const zeroSrc = new Uint32Array(sourceIds.length);
        const zeroSat = new Uint32Array([0]);

        for (let offset = 0; offset < normalizedDirs.length; offset += batchSize) {
            const batchDirs = normalizedDirs.slice(offset, offset + batchSize);
            const dirData = new Float32Array(batchDirs.length * 4);
            for (let s = 0; s < batchDirs.length; s++) {
                dirData[s * 4 + 0] = batchDirs[s][0];
                dirData[s * 4 + 1] = batchDirs[s][1];
                dirData[s * 4 + 2] = batchDirs[s][2];
            }
            const dirBuffer = makeBuffer(dirData, GPUBufferUsage.STORAGE);

            const paramsBuf = new ArrayBuffer(48);
            const u32View = new Uint32Array(paramsBuf, 0, 8);
            const f32View = new Float32Array(paramsBuf, 32, 4);
            u32View.set([width, height, batchDirs.length, triangles.length, maxSourceLevels, 0, 0, 0]);
            f32View.set([bounds[0], bounds[1], cellWidth, cellHeight]);
            const paramsBuffer = makeBuffer(new Uint8Array(paramsBuf), GPUBufferUsage.UNIFORM);

            device.queue.writeBuffer(occBuffer, 0, zeroOcc);
            device.queue.writeBuffer(srcCountBuffer, 0, zeroSrc);
            device.queue.writeBuffer(satBuffer, 0, zeroSat);

            const projectEntries: GPUBindGroupEntry[] = [
                { binding: 0, resource: { buffer: paramsBuffer } },
                { binding: 1, resource: { buffer: triBuffer } },
                { binding: 2, resource: { buffer: dirBuffer } },
                { binding: 3, resource: { buffer: occBuffer } },
                { binding: 4, resource: { buffer: srcCountBuffer } },
            ];
            if (!usedExactFallback) {
                projectEntries.push({ binding: 5, resource: { buffer: satBuffer } });
            }
            const projectGroup = device.createBindGroup({
                layout: projectPipeline.getBindGroupLayout(0),
                entries: projectEntries,
            });
            const resolveGroup = device.createBindGroup({
                layout: resolvePipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: { buffer: paramsBuffer } },
                    { binding: 1, resource: { buffer: occBuffer } },
                    { binding: 2, resource: { buffer: outBuffer } },
                ],
            });

            const encoder = device.createCommandEncoder();
            const p1 = encoder.beginComputePass();
            p1.setPipeline(projectPipeline);
            p1.setBindGroup(0, projectGroup);
            p1.dispatchWorkgroups(Math.ceil(totalReceivers / 64));
            p1.end();

            const p2 = encoder.beginComputePass();
            p2.setPipeline(resolvePipeline);
            p2.setBindGroup(0, resolveGroup);
            p2.dispatchWorkgroups(Math.ceil(totalReceivers / 64));
            p2.end();

            encoder.copyBufferToBuffer(outBuffer, 0, outStaging, 0, outBytes);
            encoder.copyBufferToBuffer(srcCountBuffer, 0, srcStaging, 0, srcBytes);
            encoder.copyBufferToBuffer(satBuffer, 0, satStaging, 0, 4);
            device.queue.submit([encoder.finish()]);

            await Promise.all([
                outStaging.mapAsync(GPUMapMode.READ),
                srcStaging.mapAsync(GPUMapMode.READ),
                satStaging.mapAsync(GPUMapMode.READ),
            ]);
            const rawOut = new Uint32Array(outStaging.getMappedRange().slice(0));
            const rawSrc = new Uint32Array(srcStaging.getMappedRange().slice(0));
            const rawSat = new Uint32Array(satStaging.getMappedRange().slice(0));
            outStaging.unmap();
            srcStaging.unmap();
            satStaging.unmap();

            totalSaturated += rawSat[0];
            for (let i = 0; i < sourceIds.length; i++) {
                sourceTotals[i] += rawSrc[i];
            }

            const batchSegments: RunSegment[] = new Array<RunSegment>(totalReceivers);
            for (let r = 0; r < totalReceivers; r++) {
                const gSlices = rawOut[r * 4 + 0];
                const pSlices = rawOut[r * 4 + 1];
                const lSlices = rawOut[r * 4 + 2];
                const sSlices = rawOut[r * 4 + 3];
                grossMinutes[r] += gSlices * sampleMinutes;
                batchSegments[r] = {
                    prefix: pSlices * sampleMinutes,
                    longest: lSlices * sampleMinutes,
                    suffix: sSlices * sampleMinutes,
                    allShadow: gSlices === batchDirs.length,
                };
            }
            stitched = stitched === null
                ? batchSegments
                : stitched.map((prev, r) => stitchTwoSegments(prev, batchSegments[r]));
        }

        const validation = await device.popErrorScope();
        const oom = await device.popErrorScope();
        if (validation) throw new Error(`WebGPU validation error: ${validation.message}`);
        if (oom) throw new Error(`WebGPU out-of-memory error: ${oom.message}`);

        const totalSlices = normalizedDirs.length;
        const sourceContributions = sourceIds
            .map((sourceId, idx) => ({
                sourceId,
                weightedAreaM2: (sourceTotals[idx] / totalSlices) * cellAreaM2,
            }))
            .filter((entry) => entry.weightedAreaM2 > 0)
            .sort((a, b) => b.weightedAreaM2 - a.weightedAreaM2);

        const runSegments = stitched ?? Array.from({ length: totalReceivers }, () => ({ prefix: 0, longest: 0, suffix: 0, allShadow: false }));
        return {
            grossMinutes,
            continuousMinutes: runSegments.map((s) => s.longest),
            runSegments,
            sourceContributions,
            usedExactFallback,
            saturatedTraces: totalSaturated,
        };
    } finally {
        for (const buf of buffers) buf.destroy();
        device.destroy();
    }
}
