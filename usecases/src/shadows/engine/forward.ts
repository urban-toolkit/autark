/// <reference types="@webgpu/types" />
import { stitchTwoSegments, type RunSegment } from './direction-graph';
import type { ShadowTriangle, ShadowVector } from './reference';
import shader from '../shaders/forward.wgsl?raw';

/**
 * Forward Shadow Accrual Maps (Shadow Profiler, Section 4) ported to WebGPU.
 *
 * Rasterizes `S` sun-direction slices in a single instanced render pass into a
 * bounded `u32` atomic depth volume, then resolves per-receiver gross shadow and
 * `prefix / longest / suffix` continuous run summaries on the GPU.
 * Automatically batches `S` to respect `device.limits.maxStorageBufferBindingSize`.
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

function packSliceProjections(
    rebasedReceivers: readonly [number, number, number][],
    rebasedTriangles: readonly [number, number, number][],
    directions: readonly ShadowVector[],
    resolution: number,
    biasMeters: number,
): Float32Array {
    // 16 floats (64 bytes) per SliceProjection struct.
    const out = new Float32Array(directions.length * 16);
    for (let s = 0; s < directions.length; s++) {
        const sun = normalize(directions[s]);
        const horiz = Math.hypot(sun[0], sun[1]);
        const right: [number, number, number] = horiz < 1e-12 ? [1, 0, 0] : [-sun[1] / horiz, sun[0] / horiz, 0];
        const up: [number, number, number] = [
            sun[1] * right[2] - sun[2] * right[1],
            sun[2] * right[0] - sun[0] * right[2],
            sun[0] * right[1] - sun[1] * right[0],
        ];

        let xmin = Infinity; let xmax = -Infinity;
        let ymin = Infinity; let ymax = -Infinity;
        let zmin = Infinity; let zmax = -Infinity;
        for (const p of rebasedReceivers) {
            const x = p[0] * right[0] + p[1] * right[1] + p[2] * right[2];
            const y = p[0] * up[0] + p[1] * up[1] + p[2] * up[2];
            const z = p[0] * sun[0] + p[1] * sun[1] + p[2] * sun[2];
            if (x < xmin) xmin = x;
            if (x > xmax) xmax = x;
            if (y < ymin) ymin = y;
            if (y > ymax) ymax = y;
            if (z < zmin) zmin = z;
            if (z > zmax) zmax = z;
        }
        for (const p of rebasedTriangles) {
            const z = p[0] * sun[0] + p[1] * sun[1] + p[2] * sun[2];
            if (z < zmin) zmin = z;
            if (z > zmax) zmax = z;
        }

        const width = (Math.max(xmax - xmin, 0.01) * resolution) / (resolution - 2);
        const height = (Math.max(ymax - ymin, 0.01) * resolution) / (resolution - 2);
        const centerX = (xmin + xmax) * 0.5;
        const centerY = (ymin + ymax) * 0.5;
        const depthRange = Math.max(zmax - zmin, 0.01);

        const base = s * 16;
        out[base + 0] = right[0]; out[base + 1] = right[1]; out[base + 2] = right[2]; out[base + 3] = centerX;
        out[base + 4] = up[0];    out[base + 5] = up[1];    out[base + 6] = up[2];    out[base + 7] = centerY;
        out[base + 8] = sun[0];   out[base + 9] = sun[1];   out[base + 10] = sun[2];  out[base + 11] = zmax;
        out[base + 12] = 2 / width;
        out[base + 13] = 2 / height;
        out[base + 14] = 1 / depthRange;
        out[base + 15] = biasMeters / depthRange;
    }
    return out;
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
        const emptySegments: RunSegment[] = receivers.map(() => ({ prefix: 0, longest: 0, suffix: 0, allShadow: false }));
        return {
            grossMinutes: receivers.map(() => 0),
            continuousMinutes: receivers.map(() => 0),
            runSegments: emptySegments,
            batchCount: 0,
        };
    }

    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter unavailable.');
    const device = await adapter.requestDevice();

    const sliceBytes = resolution * resolution * 4;
    const maxVolumeBytes = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize);
    const maxSlicesByMem = Math.floor(maxVolumeBytes / sliceBytes);
    if (maxSlicesByMem < 1 || resolution > device.limits.maxTextureDimension2D) {
        device.destroy();
        throw new Error('Forward accrual resolution exceeds WebGPU device limits.');
    }
    const batchLimit = Math.max(1, Math.min(options.maxSlicesPerBatch ?? 32, maxSlicesByMem));

    // Rebase world coordinates once for f32 precision.
    const origin = receivers[0];
    const rebasedReceivers: [number, number, number][] = receivers.map((p) => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]);
    const rebasedTriangles: [number, number, number][] = triangles.flatMap((t) =>
        t.vertices.map((p): [number, number, number] => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]));

    const vertexData = new Float32Array(rebasedTriangles.length * 3);
    for (let i = 0; i < rebasedTriangles.length; i++) {
        vertexData[i * 3 + 0] = rebasedTriangles[i][0];
        vertexData[i * 3 + 1] = rebasedTriangles[i][1];
        vertexData[i * 3 + 2] = rebasedTriangles[i][2];
    }

    const receiverData = new Float32Array(nRec * 8);
    for (let i = 0; i < nRec; i++) {
        receiverData[i * 8 + 0] = rebasedReceivers[i][0];
        receiverData[i * 8 + 1] = rebasedReceivers[i][1];
        receiverData[i * 8 + 2] = rebasedReceivers[i][2];
        const normal = options.receiverNormals?.[i];
        if (normal) {
            const len = Math.hypot(normal[0], normal[1], normal[2]) || 1;
            receiverData[i * 8 + 4] = normal[0] / len;
            receiverData[i * 8 + 5] = normal[1] / len;
            receiverData[i * 8 + 6] = normal[2] / len;
            receiverData[i * 8 + 7] = 1;
        }
    }

    const buffers: GPUBuffer[] = [];
    let dummyColor: GPUTexture | undefined;
    try {
        device.pushErrorScope('out-of-memory');
        device.pushErrorScope('validation');

        const makeBuffer = (data: ArrayBufferView, usage: GPUBufferUsageFlags) => {
            const buf = device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true });
            new Uint8Array(buf.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
            buf.unmap();
            buffers.push(buf);
            return buf;
        };

        const vertexBuffer = makeBuffer(vertexData, GPUBufferUsage.VERTEX);
        const receiverBuffer = makeBuffer(receiverData, GPUBufferUsage.STORAGE);
        const outputBytes = nRec * 16;
        const outputBuffer = device.createBuffer({ size: outputBytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
        const stagingBuffer = device.createBuffer({ size: outputBytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        buffers.push(outputBuffer, stagingBuffer);

        const maxBatchSlices = Math.min(batchLimit, sliceDirections.length);
        const volumeBuffer = device.createBuffer({
            size: maxBatchSlices * sliceBytes,
            usage: GPUBufferUsage.STORAGE,
        });
        buffers.push(volumeBuffer);

        // Minimal dummy color attachment required by WebGPU render passes with no depth attachment.
        dummyColor = device.createTexture({
            size: [resolution, resolution],
            format: 'r8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
        const dummyColorView = dummyColor.createView();

        const module = device.createShaderModule({ code: shader });
        const clearPipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'clearMain' } });
        const rasterPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: {
                module,
                entryPoint: 'rasterVertex',
                buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }],
            },
            fragment: {
                module,
                entryPoint: 'rasterFragment',
                targets: [{ format: 'r8unorm', writeMask: 0 }],
            },
            primitive: { topology: 'triangle-list', cullMode: 'none' },
        });
        const resolvePipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'resolveMain' } });

        const clearBindGroup = device.createBindGroup({
            layout: clearPipeline.getBindGroupLayout(0),
            entries: [{ binding: 0, resource: { buffer: volumeBuffer } }],
        });

        const grossMinutes = new Array<number>(nRec).fill(0);
        let stitched: RunSegment[] | null = null;
        let batchCount = 0;

        for (let offset = 0; offset < sliceDirections.length; offset += batchLimit) {
            const batchDirs = sliceDirections.slice(offset, offset + batchLimit);
            batchCount++;

            const sliceData = packSliceProjections(rebasedReceivers, rebasedTriangles, batchDirs, resolution, biasMeters);
            const sliceBuffer = makeBuffer(sliceData, GPUBufferUsage.STORAGE);
            const paramsBuffer = makeBuffer(new Uint32Array([resolution, batchDirs.length, nRec, 0]), GPUBufferUsage.UNIFORM);

            const rasterBindGroup = device.createBindGroup({
                layout: rasterPipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: { buffer: sliceBuffer } },
                    { binding: 1, resource: { buffer: paramsBuffer } },
                    { binding: 2, resource: { buffer: volumeBuffer } },
                ],
            });
            const resolveBindGroup = device.createBindGroup({
                layout: resolvePipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: { buffer: sliceBuffer } },
                    { binding: 1, resource: { buffer: paramsBuffer } },
                    { binding: 2, resource: { buffer: volumeBuffer } },
                    { binding: 3, resource: { buffer: receiverBuffer } },
                    { binding: 4, resource: { buffer: outputBuffer } },
                ],
            });

            const encoder = device.createCommandEncoder();
            const clearPass = encoder.beginComputePass();
            clearPass.setPipeline(clearPipeline);
            clearPass.setBindGroup(0, clearBindGroup);
            clearPass.dispatchWorkgroups(Math.ceil((batchDirs.length * resolution * resolution) / 64));
            clearPass.end();

            const renderPass = encoder.beginRenderPass({
                colorAttachments: [{ view: dummyColorView, loadOp: 'clear', storeOp: 'discard', clearValue: [0, 0, 0, 0] }],
            });
            renderPass.setPipeline(rasterPipeline);
            renderPass.setBindGroup(0, rasterBindGroup);
            renderPass.setVertexBuffer(0, vertexBuffer);
            renderPass.draw(rebasedTriangles.length, batchDirs.length);
            renderPass.end();

            const resolvePass = encoder.beginComputePass();
            resolvePass.setPipeline(resolvePipeline);
            resolvePass.setBindGroup(0, resolveBindGroup);
            resolvePass.dispatchWorkgroups(Math.ceil(nRec / 64));
            resolvePass.end();

            encoder.copyBufferToBuffer(outputBuffer, 0, stagingBuffer, 0, outputBytes);
            device.queue.submit([encoder.finish()]);

            await stagingBuffer.mapAsync(GPUMapMode.READ);
            const raw = new Uint32Array(stagingBuffer.getMappedRange().slice(0));
            stagingBuffer.unmap();

            const batchSegments: RunSegment[] = new Array<RunSegment>(nRec);
            for (let r = 0; r < nRec; r++) {
                const gSlices = raw[r * 4 + 0];
                const pSlices = raw[r * 4 + 1];
                const lSlices = raw[r * 4 + 2];
                const sSlices = raw[r * 4 + 3];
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

        const runSegments = stitched ?? receivers.map(() => ({ prefix: 0, longest: 0, suffix: 0, allShadow: false }));
        return {
            grossMinutes,
            continuousMinutes: runSegments.map((s) => s.longest),
            runSegments,
            batchCount,
        };
    } finally {
        dummyColor?.destroy();
        for (const buf of buffers) buf.destroy();
        device.destroy();
    }
}
