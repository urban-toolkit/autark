import { ensureAutkIds, type AutkId, resolveRenderLayerType, TriangulatorBuildings } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';
import type { RenderLayer } from '../types';
import { GpuWorkspace, internal, type GpuMatrix } from '../../workspace/workspace';
import { GpuPipeline } from '../../workspace/runtime/gpu-pipeline';
import { checkDevice, getSharedGpuDevice } from '../../workspace/runtime/device-manager';
import {
    projections,
    SLICE_FLOATS,
    type DirectionSampling,
    type DirectionalProjection,
    type Vector3,
} from './projection';
import shader from './shaders/directional.wgsl?raw';

/** Packed coordinates are local XYZ meters. Collection coordinates use the supplied XY origin. */
type DirectionalScene = {
    /** Default mode for prepareRender. */
    mode?: 'directional';
    coordinateOrigin?: [number, number];
} & (
    | { layers: RenderLayer[]; mesh?: never }
    | { mesh: { positions: Float32Array; indices?: Uint32Array }; layers?: never }
);

export type PackedDirectionalInput = DirectionalScene & {
    /** May be omitted when supplying workspace receivers to runGpu. */
    receivers?: Float32Array;
    normals?: Float32Array;
};
export type FeatureDirectionalInput = DirectionalScene & {
    receivers: FeatureCollection<Point>;
    normals?: ReadonlyMap<AutkId, Vector3>;
};
export type DirectionalInput = PackedDirectionalInput | FeatureDirectionalInput;

export interface DirectionalOptions {
    sampling: DirectionSampling;
    projection?: DirectionalProjection;
    resolution?: number;
    biasMeters?: number;
    maxSlicesPerBatch?: number;
    /** Request a byte mask per sample as well as run summaries. */
    output?: 'summary' | 'masks';
    signal?: AbortSignal;
}
export interface GpuReceivers {
    positions: GpuMatrix;
    normals?: GpuMatrix;
    valid?: GpuMatrix;
    /** Conservative local XYZ bounds used for fitting without reading positions back. */
    bounds: readonly [Vector3, Vector3];
}
export interface GpuDirectionalOptions extends DirectionalOptions {
    receivers?: GpuReceivers;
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
export interface FeatureDirectionalResult {
    byId: ReadonlyMap<AutkId, {
        count: number;
        longestRun: number;
        prefix: number;
        suffix: number;
        blocked?: boolean;
        mask?: Uint8Array;
    }>;
    sampleCount: number;
    batchCount: number;
}

export interface PreparedFeatureScene {
    run(options: DirectionalOptions): Promise<FeatureDirectionalResult>;
    dispose(): Promise<void>;
}

export interface PreparedScene {
    run(options: DirectionalOptions): Promise<DirectionalResult>;
    /** u32 columns count, prefix, longest, suffix, followed by optional packed masks. */
    runGpu(gpu: GpuWorkspace, options: GpuDirectionalOptions): Promise<GpuMatrix>;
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
            const geometry = TriangulatorBuildings.buildPackedMesh(layer.collection, origin, false, layer.id, undefined, layer.crs).geometry;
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
    const { receivers = new Float32Array(), normals } = input;
    const n = receivers instanceof Float32Array ? receivers.length / 3 : receivers.features.length;
    const ids = receivers instanceof Float32Array ? undefined :
        ensureAutkIds(receivers).features.map(feature => feature.autkId);
    if (!Number.isInteger(n) || (normals && (normals instanceof Float32Array ?
        ids || normals.length !== 3 * n : !ids || normals.size !== n))) throw new Error('Invalid receiver dimensions.');
    const points = new Float32Array(n * 8);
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
            const normal = normals instanceof Float32Array ? normals.subarray(3 * i, 3 * i + 3) : normals.get(ids![i]);
            if (!normal || normal.length !== 3) throw new Error('Expected one normal for each receiver ID.');
            const [a, b, c] = normal;
            const length = Math.hypot(a, b, c);
            if (!length) throw new Error('Expected nonzero receiver normals.');
            points.set([a / length, b / length, c / length, 1], i * 8 + 4);
        }
    }
    if (!points.every(Number.isFinite)) throw new Error('Invalid receiver coordinates or normals.');
    return { vertices, indices, points, ids };
}

function fitCorners({ bounds: [lo, hi] }: GpuReceivers) {
    if (
        lo.length !== 3 ||
        hi.length !== 3 ||
        !lo.every((x, i) => Number.isFinite(x) && Number.isFinite(hi[i]) && x <= hi[i])
    )
        throw new Error('Expected ordered finite XYZ receiver bounds.');
    const corners = new Float32Array(8 * 8);
    for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) corners[i * 8 + j] = i & (1 << j) ? hi[j] : lo[j];
    if (!corners.every(Number.isFinite)) throw new Error('Receiver bounds exceed f32 range.');
    return corners;
}

async function packGpu(gpu: GpuWorkspace, { positions, normals, valid }: GpuReceivers) {
    const rows = positions.rows;
    if (
        positions.kind !== 'f32' ||
        positions.cols !== 3 ||
        (normals && (normals.kind !== 'f32' || normals.cols !== 3 || normals.rows !== rows)) ||
        (valid && (valid.kind !== 'u32' || valid.cols !== 1 || valid.rows !== rows))
    )
        throw new Error('Expected f32 XYZ positions and matching normals and u32 validity rows.');
    const inputs = [positions];
    if (normals) inputs.push(normals);
    if (valid) inputs.push(valid);
    return gpu.map({
        inputs,
        rows,
        cols: 8,
        body: `
            if (col < 3u) {return x0[row*3u+col];}
            if (col == 3u) {return ${valid ? 'select(-1.0,0.0,x' + (inputs.length - 1) + '[row]!=0u)' : '0.0'};}
            ${normals ? 'if (col < 7u) {return x1[row*3u+col-4u];} return 1.0;' : 'return 0.0;'}
        `,
    });
}

/** Shared vertex and receiver buffers survive successive queries on the same snapshot. */
export async function prepareScene(input: DirectionalInput): Promise<PreparedScene | PreparedFeatureScene> {
    const packed = pack(input);
    const scene = new Scene(await getSharedGpuDevice(), packed);
    try {
        await scene.init();
        const { ids } = packed;
        if (!ids) return scene;
        return {
            dispose: () => scene.dispose(),
            async run(options: DirectionalOptions): Promise<FeatureDirectionalResult> {
                const { sampling } = options;
                const sampleCount = sampling.type === 'directions' ? sampling.directions.length : sampling.samples;
                const data = await scene.run(options);
                const byId = new Map(ids.map((id, i) => [id, {
                    count: data.count[i],
                    longestRun: data.longestRun[i],
                    prefix: data.prefix[i],
                    suffix: data.suffix[i],
                    blocked: data.blocked && Boolean(data.blocked[i]),
                    mask: data.masks && Uint8Array.from(data.masks, mask => mask[i]),
                }]));
                return { byId, sampleCount, batchCount: data.batchCount };
            },
        };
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
    private orthographic!: { raster: GPURenderPipeline; resolve: GPUComputePipeline };
    private projective?: { raster: GPURenderPipeline; resolve: GPUComputePipeline };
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
            this.orthographic = this.createPipelines(false);
        });
    }

    private createPipelines(projective: boolean) {
        const d = this.device;
        const constants = { PROJECTIVE: +projective };
        const module = d.createShaderModule({ code: shader });
        const raster = d.createRenderPipeline({
            layout: 'auto',
            vertex: {
                module,
                constants,
                entryPoint: 'rasterVertex',
                buffers: [{ arrayStride: 12, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }],
            },
            fragment: {
                module,
                constants,
                entryPoint: 'rasterFragment',
                targets: [{ format: 'r8unorm', writeMask: 0 }],
            },
            primitive: { topology: 'triangle-list', cullMode: 'none' },
        });
        const resolve = d.createComputePipeline({
            layout: 'auto',
            compute: { module, constants, entryPoint: 'resolveMain' },
        });
        return { raster, resolve };
    }

    run(options: DirectionalOptions) {
        options = { ...options, sampling: structuredClone(options.sampling) };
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

    runGpu(gpu: GpuWorkspace, options: GpuDirectionalOptions) {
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
            receivers,
            projection: warp,
            resolution = 512,
            biasMeters = 0.05,
            maxSlicesPerBatch = 32,
            signal,
            output: mode,
        }: GpuDirectionalOptions,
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
        const n = receivers ? receivers.positions.rows : points.length / 8;
        if (Math.ceil(n / 64) > limits.maxComputeWorkgroupsPerDimension) throw new Error('Too many receivers.');
        const views = projections(
            sampling,
            vertices,
            receivers ? fitCorners(receivers) : points,
            resolution,
            biasMeters,
            warp,
        );
        const bytes = resolution * resolution * 4;
        const capacity = Math.min(
            maxSlicesPerBatch,
            views.count,
            Math.floor(Math.min(limits.maxBufferSize, limits.maxStorageBufferBindingSize, 256 * 1024 * 1024) / bytes),
        );
        if (capacity < 1) throw new Error('A depth slice exceeds the volume budget.');
        let batchCount = 0;
        if (!n) return { matrix: undefined, batchCount };
        if (warp && !this.projective) {
            this.projective = await this.submitInErrorScopes(d, 'prepare projective rendering', () =>
                this.createPipelines(true),
            );
        }
        const { raster, resolve } = warp ? this.projective! : this.orthographic;
        const columns = 4 + (mode === 'masks' ? Math.ceil(views.count / 32) : 0);
        const resources: (GPUTexture | GPUBuffer)[] = [];
        let packed: GpuMatrix | undefined;
        let matrix: GpuMatrix | undefined;
        try {
            if (receivers) packed = await packGpu(gpu, receivers);
            const receiverBuffer = packed ? gpu[internal]().storage(packed, d) : this.receivers;
            matrix = await gpu.zeros(n, columns, 'u32');
            const output = gpu[internal]().storage(matrix, d);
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
                    slices: allocate(capacity * SLICE_FLOATS * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST),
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
                    draw.setPipeline(raster);
                    draw.setBindGroup(0, bind(raster, [slices, params, volume]));
                    draw.setVertexBuffer(0, this.vertex);
                    if (this.index && indices) {
                        draw.setIndexBuffer(this.index, 'uint32');
                        draw.drawIndexed(indices.length, length);
                    } else draw.draw(vertices.length / 3, length);
                    draw.end();
                    const pass = encoder.beginComputePass();
                    pass.setPipeline(resolve);
                    pass.setBindGroup(0, bind(resolve, [slices, params, volume, receiverBuffer, output]));
                    pass.dispatchWorkgroups(Math.ceil(n / 64));
                    pass.end();
                    d.queue.submit([encoder.finish()]);
                });
                batchCount++;
            }
            checkDevice(this.device);
            signal?.throwIfAborted();
            return { matrix, batchCount };
        } catch (error) {
            if (matrix) gpu.release(matrix);
            throw error;
        } finally {
            if (packed) gpu.release(packed);
            if (signal?.aborted && batchCount) await d.queue.onSubmittedWorkDone().catch(() => {});
            for (const resource of resources) resource.destroy();
        }
    }
}
