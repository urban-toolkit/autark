import { ensureAutkIds, resolveRenderLayerType, TriangulatorBuildings } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';
import type { RenderLayer } from '../api';
import { GpuWorkspace, internal, type GpuMatrix } from '../runtime/workspace';
import { GpuPipeline } from '../compute-pipeline';
import { checkDevice, getSharedGpuDevice } from '../device-manager';
import { projections, type DirectionSampling } from './projection';
import shader from '../shaders/directional.wgsl?raw';

/** Packed coordinates are local XYZ meters. Collection coordinates use the supplied XY origin. */
export type DirectionalInput = {
    receivers: Float32Array | FeatureCollection<Point>;
    normals?: Float32Array;
    coordinateOrigin?: [number, number];
} & (
    | { layers: RenderLayer[]; mesh?: never }
    | { mesh: { positions: Float32Array; indices?: Uint32Array }; layers?: never }
);

export interface DirectionalOptions {
    sampling: DirectionSampling;
    resolution?: number;
    biasMeters?: number;
    maxSlicesPerBatch?: number;
    /** Request a byte mask per sample as well as run summaries. */
    output?: 'summary' | 'masks';
    signal?: AbortSignal;
}
export interface DirectionalResult {
    count: Uint32Array;
    longestRun: Uint32Array;
    prefix: Uint32Array;
    suffix: Uint32Array;
    /** Available for a single direction only. */
    blocked?: Uint8Array;
    masks?: Uint8Array[];
    batchCount: number;
}
export interface PreparedScene {
    run(options: DirectionalOptions): Promise<DirectionalResult>;
    /** u32 columns count, prefix, longest, suffix, followed by optional packed masks. */
    runGpu(gpu: GpuWorkspace, options: DirectionalOptions): Promise<GpuMatrix>;
    dispose(): Promise<void>;
}

function pack(input: DirectionalInput) {
    const origin = input.coordinateOrigin ?? [0, 0];
    if (origin.length !== 2 || !origin.every(Number.isFinite)) throw new Error('Invalid origin.');
    let vertices: Float32Array, indices: Uint32Array | undefined;
    if (input.mesh) {
        vertices = input.mesh.positions.slice();
        indices = input.mesh.indices?.slice();
    } else {
        if (!input.layers.length) throw new Error('Missing render layers.');
        const chunks = input.layers.map((layer) => {
            if (resolveRenderLayerType(layer.collection, layer.id, 'compute', layer.type) !== 'buildings')
                throw new Error('Directional layers must be buildings or supply a triangle mesh.');
            const geometry = TriangulatorBuildings.buildPackedMesh(layer.collection, origin, false, layer.id).geometry;
            if (!geometry.indices?.length) throw new Error('Empty building mesh: ' + layer.id);
            const scale = layer.buildingHeightScale ?? 1;
            if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid building scale.');
            return { positions: geometry.position, indices: geometry.indices, scale };
        });
        vertices = new Float32Array(chunks.reduce((n, c) => n + c.positions.length, 0));
        indices = new Uint32Array(chunks.reduce((n, c) => n + c.indices.length, 0));
        let cursor = 0,
            index = 0;
        for (const chunk of chunks) {
            vertices.set(chunk.positions, cursor);
            for (let j = cursor + 2; j < cursor + chunk.positions.length; j += 3) vertices[j] *= chunk.scale;
            for (const i of chunk.indices) indices[index++] = i + cursor / 3;
            cursor += chunk.positions.length;
        }
    }
    if (
        vertices.length % 3 ||
        !vertices.every(Number.isFinite) ||
        (indices ? indices.length % 3 || indices.some((i) => i >= vertices.length / 3) : vertices.length % 9)
    )
        throw new Error('Expected finite XYZ triangles with valid indices.');
    const { receivers, normals } = input;
    const n = receivers instanceof Float32Array ? receivers.length / 3 : receivers.features.length;
    if (!Number.isInteger(n) || (normals && normals.length !== 3 * n)) throw new Error('Invalid receiver dimensions.');
    const points = new Float32Array(n * 8);
    if (!(receivers instanceof Float32Array)) ensureAutkIds(receivers);
    for (let i = 0; i < n; i++) {
        if (receivers instanceof Float32Array) {
            points[i * 8] = receivers[3 * i];
            points[i * 8 + 1] = receivers[3 * i + 1];
            points[i * 8 + 2] = receivers[3 * i + 2];
        } else {
            const g = receivers.features[i].geometry;
            if (g?.type !== 'Point' || g.coordinates.length !== 3) throw new Error('Expected XYZ Point receivers.');
            points.set([g.coordinates[0] - origin[0], g.coordinates[1] - origin[1], g.coordinates[2]], i * 8);
        }
        if (normals) {
            const a = normals[i * 3],
                b = normals[i * 3 + 1],
                c = normals[i * 3 + 2],
                length = Math.hypot(a, b, c);
            if (!length) throw new Error('Expected nonzero receiver normals.');
            points.set([a / length, b / length, c / length, 1], i * 8 + 4);
        }
    }
    if (!points.every(Number.isFinite)) throw new Error('Invalid receiver coordinates or normals.');
    return { vertices, indices, points };
}

/** Shared vertex and receiver buffers survive successive queries on the same snapshot. */
export async function prepareScene(input: DirectionalInput): Promise<PreparedScene> {
    const packed = pack(input);
    const scene = new Scene(await getSharedGpuDevice(), packed);
    try {
        await scene.init();
        return scene;
    } catch (e) {
        await scene.dispose();
        throw e;
    }
}

class Scene extends GpuPipeline implements PreparedScene {
    private queue = Promise.resolve();
    private closed = false;
    private persistent: GPUBuffer[] = [];
    private vertex!: GPUBuffer;
    private index?: GPUBuffer;
    private receivers!: GPUBuffer;
    private raster!: GPURenderPipeline;
    private resolve!: GPUComputePipeline;
    constructor(
        private device: GPUDevice,
        private data: ReturnType<typeof pack>,
    ) {
        super();
    }

    async init() {
        const d = this.device;
        const { vertices, indices, points } = this.data;
        const n = points.length / 8;
        const limits = d.limits;
        if (
            Math.ceil(n / 64) > limits.maxComputeWorkgroupsPerDimension ||
            points.byteLength > limits.maxStorageBufferBindingSize ||
            Math.max(vertices.byteLength, indices?.byteLength ?? 0, points.byteLength) > limits.maxBufferSize
        )
            throw new Error('Directional geometry exceeds device limits.');
        await this.submitInErrorScopes(d, 'prepare directional geometry', () => {
            const upload = (a: ArrayBufferView, usage: number) => {
                const b = this.createBuffer(
                    d,
                    Math.max(4, a.byteLength),
                    usage | GPUBufferUsage.COPY_DST,
                    a.byteLength ? a : undefined,
                );
                this.persistent.push(b);
                return b;
            };
            this.vertex = upload(vertices, GPUBufferUsage.VERTEX);
            if (indices) this.index = upload(indices, GPUBufferUsage.INDEX);
            this.receivers = upload(points, GPUBufferUsage.STORAGE);
            const module = d.createShaderModule({ code: shader });
            this.raster = d.createRenderPipeline({
                layout: 'auto',
                vertex: {
                    module,
                    entryPoint: 'rasterVertex',
                    buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }],
                },
                fragment: { module, entryPoint: 'rasterFragment', targets: [{ format: 'r8unorm', writeMask: 0 }] },
                primitive: { topology: 'triangle-list', cullMode: 'none' },
            });
            this.resolve = d.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'resolveMain' } });
        });
    }

    run(options: DirectionalOptions) {
        return this.enqueue(() =>
            GpuWorkspace.run(async (gpu) => {
                const n = this.data.points.length / 8;
                const samples =
                    options.sampling.type === 'directions'
                        ? options.sampling.directions.length
                        : options.sampling.samples;
                const { matrix, batchCount } = await this.execute(gpu, options);
                const raw = matrix ? await gpu.read(matrix) : new Uint32Array();
                const count = new Uint32Array(n),
                    prefix = new Uint32Array(n),
                    longestRun = new Uint32Array(n),
                    suffix = new Uint32Array(n);
                const masks =
                    options.output === 'masks' ? Array.from({ length: samples }, () => new Uint8Array(n)) : undefined;
                if (matrix)
                    for (let i = 0; i < n; i++) {
                        const offset = i * matrix.cols;
                        count[i] = raw[offset];
                        prefix[i] = raw[offset + 1];
                        longestRun[i] = raw[offset + 2];
                        suffix[i] = raw[offset + 3];
                        if (masks)
                            for (let j = 0; j < samples; j++)
                                masks[j][i] = (raw[offset + 4 + (j >>> 5)] >>> (j & 31)) & 1;
                    }
                return {
                    count,
                    prefix,
                    longestRun,
                    suffix,
                    batchCount,
                    masks,
                    blocked: samples === 1 ? Uint8Array.from(count) : undefined,
                };
            }, options.signal),
        );
    }

    runGpu(gpu: GpuWorkspace, options: DirectionalOptions) {
        return this.enqueue(async () => {
            const { matrix } = await this.execute(gpu, options);
            if (!matrix) throw new Error('GPU output requires at least one receiver.');
            return matrix;
        });
    }

    private enqueue<T>(work: () => Promise<T>) {
        if (this.closed) return Promise.reject(new Error('Scene disposed.'));
        const next = this.queue.then(work);
        this.queue = next.then(
            () => {},
            () => {},
        );
        return next;
    }
    async dispose() {
        this.closed = true;
        await this.queue;
        for (const b of this.persistent) b.destroy();
        this.persistent = [];
    }

    private async execute(
        gpu: GpuWorkspace,
        {
            sampling,
            resolution = 512,
            biasMeters = 0.05,
            maxSlicesPerBatch = 32,
            signal,
            output: mode,
        }: DirectionalOptions,
    ) {
        signal?.throwIfAborted();
        checkDevice(this.device);
        const d = this.device,
            limits = d.limits;
        if (
            !Number.isSafeInteger(resolution) ||
            resolution < 8 ||
            resolution > limits.maxTextureDimension2D ||
            !Number.isFinite(biasMeters) ||
            biasMeters < 0 ||
            !Number.isSafeInteger(maxSlicesPerBatch) ||
            maxSlicesPerBatch < 1
        )
            throw new Error('Invalid directional resolution, bias or batch size.');
        const { vertices, indices, points } = this.data;
        const n = points.length / 8;
        const views = projections(sampling, vertices, points, resolution, biasMeters);
        const bytes = resolution * resolution * 4;
        const capacity = Math.min(
            maxSlicesPerBatch,
            views.count,
            Math.floor(Math.min(limits.maxBufferSize, limits.maxStorageBufferBindingSize, 256 * 1024 * 1024) / bytes),
        );
        if (capacity < 1) throw new Error('A depth slice exceeds the volume budget.');
        let batchCount = 0;
        if (!n) return { matrix: undefined, batchCount };
        const columns = 4 + (mode === 'masks' ? Math.ceil(views.count / 32) : 0);
        const matrix = await gpu.zeros(n, columns, 'u32');
        const output = gpu[internal]().storage(matrix, d);
        const resources: (GPUTexture | GPUBuffer)[] = [];
        try {
            const { volume, params, slices, view } = await this.submitInErrorScopes(d, 'allocate depth volume', () => {
                const allocate = (size: number, usage: number) => {
                    const b = this.createBuffer(d, size, usage);
                    resources.push(b);
                    return b;
                };
                const texture = d.createTexture({
                    size: [resolution, resolution],
                    format: 'r8unorm',
                    usage: GPUTextureUsage.RENDER_ATTACHMENT,
                });
                resources.push(texture);
                return {
                    volume: allocate(capacity * bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST),
                    slices: allocate(capacity * 64, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST),
                    params: allocate(16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST),
                    view: texture.createView(),
                };
            });
            for (let start = 0; start < views.count; start += capacity) {
                signal?.throwIfAborted();
                const length = Math.min(capacity, views.count - start);
                const projection = views.slice(start, length);
                await this.submitInErrorScopes(d, 'directional occlusion', () => {
                    d.queue.writeBuffer(slices, 0, projection);
                    d.queue.writeBuffer(params, 0, new Uint32Array([resolution, length, n, start]));
                    const bind = (pipeline: GPUComputePipeline | GPURenderPipeline, buffers: GPUBuffer[]) =>
                        d.createBindGroup({
                            layout: pipeline.getBindGroupLayout(0),
                            entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
                        });
                    const encoder = d.createCommandEncoder();
                    encoder.clearBuffer(volume, 0, bytes * length);
                    const draw = encoder.beginRenderPass({
                        colorAttachments: [{ view, loadOp: 'clear', storeOp: 'discard' }],
                    });
                    draw.setPipeline(this.raster);
                    draw.setBindGroup(0, bind(this.raster, [slices, params, volume]));
                    draw.setVertexBuffer(0, this.vertex);
                    if (this.index && indices) {
                        draw.setIndexBuffer(this.index, 'uint32');
                        draw.drawIndexed(indices.length, length);
                    } else draw.draw(vertices.length / 3, length);
                    draw.end();
                    const pass = encoder.beginComputePass();
                    pass.setPipeline(this.resolve);
                    pass.setBindGroup(0, bind(this.resolve, [slices, params, volume, this.receivers, output]));
                    pass.dispatchWorkgroups(Math.ceil(n / 64));
                    pass.end();
                    d.queue.submit([encoder.finish()]);
                });
                batchCount++;
            }
            checkDevice(this.device);
            signal?.throwIfAborted();
            return { matrix, batchCount };
        } finally {
            if (signal?.aborted && batchCount) await d.queue.onSubmittedWorkDone().catch(() => {});
            for (const resource of resources) resource.destroy();
        }
    }
}
