/// <reference types="@webgpu/types" />
import type { ShadowTriangle, ShadowVector } from '../../../src/shadows/src/geometry';
import shader from './reference-depth.wgsl?raw';

/**
 * Conventional directional depth-map baseline. This is rasterized and approximate,
 * not the paper's forward accrual map and not a source-attribution method.
 */
export async function computeDepthShadows(
    receivers: readonly ShadowVector[], towardSun: ShadowVector, triangles: readonly ShadowTriangle[],
    options: { resolution?: number; biasMeters?: number } = {},
): Promise<Array<'sunlit' | 'shadow' | 'no-daylight'>> {
    const resolution = options.resolution ?? 512;
    const bias = options.biasMeters ?? 0.05;
    const length = Math.hypot(...towardSun);
    if (!towardSun.every(Number.isFinite) || !Number.isFinite(length) || length === 0) throw new Error('Sun direction must be finite and nonzero.');
    if (!Number.isSafeInteger(resolution) || resolution < 8) throw new Error('Depth resolution must be an integer of at least 8.');
    if (!Number.isFinite(bias) || bias < 0) throw new Error('Depth bias must be finite and nonnegative.');
    if (receivers.some(point => !point.every(Number.isFinite)) || triangles.some(triangle =>
        triangle.vertices.some(point => !point.every(Number.isFinite)))) throw new Error('Coordinates must be finite.');
    if (!receivers.length) return [];
    if (towardSun[2] <= 0) return receivers.map(() => 'no-daylight');
    if (!triangles.length) return receivers.map(() => 'sunlit');

    // Rebase before projection so world-scale coordinates retain local precision.
    const origin = receivers[0];
    const sun = towardSun.map(value => value / length);
    const horizontal = Math.hypot(sun[0], sun[1]);
    const right = horizontal < 1e-12 ? [1, 0, 0] : [-sun[1] / horizontal, sun[0] / horizontal, 0];
    const up = [sun[1] * right[2] - sun[2] * right[1], sun[2] * right[0] - sun[0] * right[2], sun[0] * right[1] - sun[1] * right[0]];
    const rx = right[0]; const ry = right[1]; const rz = right[2];
    const ux = up[0]; const uy = up[1]; const uz = up[2];
    const sx = sun[0]; const sy = sun[1]; const sz = sun[2];
    const ox = origin[0]; const oy = origin[1]; const oz = origin[2];

    const projReceivers = new Float32Array(receivers.length * 3);
    let xmin = Infinity; let xmax = -Infinity; let ymin = Infinity; let ymax = -Infinity; let zmin = Infinity; let zmax = -Infinity;
    for (let i = 0; i < receivers.length; i++) {
        const pt = receivers[i];
        const dx = pt[0] - ox; const dy = pt[1] - oy; const dz = pt[2] - oz;
        const x = dx * rx + dy * ry + dz * rz;
        const y = dx * ux + dy * uy + dz * uz;
        const z = dx * sx + dy * sy + dz * sz;
        projReceivers[i * 3] = x;
        projReceivers[i * 3 + 1] = y;
        projReceivers[i * 3 + 2] = z;
        if (x < xmin) xmin = x;
        if (x > xmax) xmax = x;
        if (y < ymin) ymin = y;
        if (y > ymax) ymax = y;
        if (z < zmin) zmin = z;
        if (z > zmax) zmax = z;
    }

    const vertices = new Float32Array(triangles.length * 9);
    for (let t = 0; t < triangles.length; t++) {
        const verts = triangles[t].vertices;
        const base = t * 9;
        for (let k = 0; k < 3; k++) {
            const pt = verts[k];
            const dx = pt[0] - ox; const dy = pt[1] - oy; const dz = pt[2] - oz;
            const x = dx * rx + dy * ry + dz * rz;
            const y = dx * ux + dy * uy + dz * uz;
            const z = dx * sx + dy * sy + dz * sz;
            vertices[base + k * 3] = x;
            vertices[base + k * 3 + 1] = y;
            vertices[base + k * 3 + 2] = z;
            if (z < zmin) zmin = z;
            if (z > zmax) zmax = z;
        }
    }

    // A pixel guard keeps the outermost receivers away from the clipping boundary.
    const width = Math.max(xmax - xmin, 0.01) * resolution / (resolution - 2);
    const height = Math.max(ymax - ymin, 0.01) * resolution / (resolution - 2);
    const centerX = (xmin + xmax) / 2; const centerY = (ymin + ymax) / 2;
    const depthRange = Math.max(zmax - zmin, 0.01);
    const invHalfW = 2 / width;
    const invHalfH = 2 / height;
    const invDepth = 1 / depthRange;
    for (let i = 0; i < vertices.length; i += 3) {
        vertices[i] = (vertices[i] - centerX) * invHalfW;
        vertices[i + 1] = (vertices[i + 1] - centerY) * invHalfH;
        vertices[i + 2] = (zmax - vertices[i + 2]) * invDepth;
    }

    const points = new Float32Array(receivers.length * 4);
    const invW = 1 / width;
    const invH = 1 / height;
    const maxPx = resolution - 1;
    for (let i = 0; i < receivers.length; i++) {
        const x = projReceivers[i * 3];
        const y = projReceivers[i * 3 + 1];
        const z = projReceivers[i * 3 + 2];
        const px = Math.floor(((x - centerX) * invW + 0.5) * resolution);
        const py = Math.floor((0.5 - (y - centerY) * invH) * resolution);
        points[i * 4] = px < 0 ? 0 : px > maxPx ? maxPx : px;
        points[i * 4 + 1] = py < 0 ? 0 : py > maxPx ? maxPx : py;
        points[i * 4 + 2] = (zmax - z) * invDepth;
        points[i * 4 + 3] = 0;
    }
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter unavailable.');
    const device = await adapter.requestDevice();
    if (resolution > device.limits.maxTextureDimension2D || Math.ceil(receivers.length / 64) > device.limits.maxComputeWorkgroupsPerDimension
        || Math.max(vertices.byteLength, points.byteLength, receivers.length * 4) > device.limits.maxBufferSize
        || points.byteLength > device.limits.maxStorageBufferBindingSize || receivers.length * 4 > device.limits.maxStorageBufferBindingSize) {
        device.destroy();
        throw new Error('Depth-map workload exceeds WebGPU device limits.');
    }
    const buffers: GPUBuffer[] = [];
    let texture: GPUTexture | undefined;
    try {
        device.pushErrorScope('out-of-memory');
        device.pushErrorScope('validation');
        const buffer = (data: Float32Array, usage: GPUBufferUsageFlags) => {
            const result = device.createBuffer({ size: data.byteLength, usage, mappedAtCreation: true });
            new Float32Array(result.getMappedRange()).set(data); result.unmap(); buffers.push(result); return result;
        };
        const vertexBuffer = buffer(vertices, GPUBufferUsage.VERTEX);
        const pointBuffer = buffer(points, GPUBufferUsage.STORAGE);
        const biasBuffer = buffer(new Float32Array([bias / depthRange, 0, 0, 0]), GPUBufferUsage.UNIFORM);
        const output = device.createBuffer({ size: receivers.length * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC }); buffers.push(output);
        const staging = device.createBuffer({ size: receivers.length * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); buffers.push(staging);
        texture = device.createTexture({ size: [resolution, resolution], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
        const module = device.createShaderModule({ code: shader });
        const render = device.createRenderPipeline({ layout: 'auto', vertex: { module, entryPoint: 'vertexMain',
            buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' }, depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' } });
        const compute = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'computeMain' } });
        const view = texture.createView();
        const group = device.createBindGroup({ layout: compute.getBindGroupLayout(0), entries: [
            { binding: 0, resource: view }, { binding: 1, resource: { buffer: pointBuffer } },
            { binding: 2, resource: { buffer: output } }, { binding: 3, resource: { buffer: biasBuffer } },
        ] });
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
        pass.setPipeline(render); pass.setVertexBuffer(0, vertexBuffer); pass.draw(vertices.length / 3); pass.end();
        const query = encoder.beginComputePass(); query.setPipeline(compute); query.setBindGroup(0, group);
        query.dispatchWorkgroups(Math.ceil(receivers.length / 64)); query.end();
        encoder.copyBufferToBuffer(output, 0, staging, 0, receivers.length * 4);
        device.queue.submit([encoder.finish()]);
        const validationError = await device.popErrorScope();
        const memoryError = await device.popErrorScope();
        if (validationError || memoryError) throw new Error(`Depth map GPU error: ${(validationError ?? memoryError)!.message}`);
        await staging.mapAsync(GPUMapMode.READ);
        const results = Array.from(new Uint32Array(staging.getMappedRange()), value => value ? 'shadow' as const : 'sunlit' as const);
        staging.unmap();
        return results;
    } finally {
        for (const resource of buffers) resource.destroy();
        texture?.destroy();
        device.destroy();
    }
}
