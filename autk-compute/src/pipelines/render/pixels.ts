import { GpuPipeline } from '../../workspace/runtime/gpu-pipeline';
import { checkDevice, getSharedGpuDevice } from '../../workspace/runtime/device-manager';
import { packTriangleScene, type RayFeature, type RaySceneInput } from '../triangle-scene';
import { internal, GpuWorkspace, type GpuMatrix } from '../../workspace/workspace';
import vertex from './shaders/render-pixels.wgsl?raw';

const attributes = {
    position: [3, 'f32'],
    normal: [3, 'f32'],
    featureId: [1, 'u32'],
    layerId: [1, 'u32'],
    depth: [1, 'f32'],
    valid: [1, 'u32'],
} as const;

/* Public names come directly from the channel descriptors above. */
/** A requested pixel channel. Choose position, normal, featureId, layerId, depth or valid. */
export type PixelAttribute = keyof typeof attributes;
export type PixelOutput = readonly PixelAttribute[];

export interface PixelView<O extends PixelOutput = PixelOutput> {
    /** Column-major local XYZ to WebGPU clip space, with depth in [0, w]. */
    camera: Float32Array | readonly number[];
    width: number;
    height: number;
    output: O;
    signal?: AbortSignal;
}

export type PixelRenderParams<O extends PixelOutput = PixelOutput> = RaySceneInput & PixelView<O>;
export type PixelSceneInput = RaySceneInput & { mode: 'pixels' };

/** @inline */
interface PixelMetadata {
    width: number;
    height: number;
    /** Resolve featureId and layerId indices. Both tables are empty for caller-indexed meshes. */
    features: readonly RayFeature[];
    layers: readonly string[];
}

type Channels<O extends PixelOutput, T> = number extends O['length']
    ? Partial<Pick<T, O[number] & keyof T>>
    : Pick<T, O[number] & keyof T>;
/** @inline */
type HostArrays = {
    [K in PixelAttribute]: (typeof attributes)[K][1] extends 'u32' ? Uint32Array : Float32Array;
};

/** Dimensions and identity tables plus one typed array per requested channel. */
export type RenderPixels<O extends PixelOutput = PixelOutput> = PixelMetadata & Channels<O, HostArrays>;
/** Dimensions and identity tables plus one GPU matrix per requested channel. */
export type GpuRenderPixels<O extends PixelOutput = PixelOutput> = PixelMetadata &
    Channels<O, Record<PixelAttribute, GpuMatrix>>;

export interface PreparedPixelRender {
    run<const O extends PixelOutput>(options: PixelView<O>): Promise<RenderPixels<O>>;
    runGpu<const O extends PixelOutput>(gpu: GpuWorkspace, options: PixelView<O>): Promise<GpuRenderPixels<O>>;
    dispose(): Promise<void>;
}

export async function preparePixels(input: RaySceneInput): Promise<PreparedPixelRender> {
    if (Boolean(input.mesh) === Boolean(input.layers))
        throw new Error('Supply exactly one render source, mesh or layers.');
    const { words, count, features } = packTriangleScene(input, 'layer');
    const layers = input.layers?.map((layer) => layer.id) ?? [];
    const scene = new PixelRenderer(await getSharedGpuDevice(), count, features, layers);
    try {
        await scene.init(words);
        return scene;
    } catch (error) {
        await scene.dispose();
        throw error;
    }
}

export async function renderPixels(params: PixelRenderParams, gpu?: GpuWorkspace) {
    params.signal?.throwIfAborted();
    if ('aggregation' in params || 'viewpoints' in params)
        throw new Error('Pixel output requires a camera matrix and dimensions, without viewpoint aggregation.');
    const scene = await preparePixels(params);
    try {
        return await (gpu ? scene.runGpu(gpu, params) : scene.run(params));
    } finally {
        await scene.dispose();
    }
}

// The depth attachment is sufficient for depth alone. A compact triangle ID resolves
// everything else except position, which needs perspective-correct interpolation.
function pixelShader(output: PixelOutput) {
    const position = output.includes('position');
    const hits = output.some((k) => k !== 'depth');
    const geometry = output.some((k) => k === 'normal' || k === 'featureId' || k === 'layerId');
    const format: GPUTextureFormat = position ? 'rgba32uint' : 'r32uint';
    // Finish the depth test before writing any channels, including validity.
    const writes: Record<PixelAttribute, string> = {
        valid: 'valid[i]=1u;',
        position: 'for(var j=0u;j<3u;j++){position[i*3u+j]=bitcast<f32>(hit[j]);}',
        normal: 'let n=normalize(cross(t.b-t.a,t.c-t.a)); for(var j=0u;j<3u;j++){normal[i*3u+j]=n[j];}',
        featureId: 'featureId[i]=t.owner;',
        layerId: 'layerId[i]=t.layer;',
        depth: '',
    };
    const unpack = `
        @group(0) @binding(2) var hits:texture_2d<u32>;
        @group(0) @binding(3) var depths:texture_depth_2d;
        ${output.map((k, i) => `@group(0) @binding(${i + 4}) var<storage,read_write> ${k}:array<${attributes[k][1]}>;`).join('\n')}
        @compute @workgroup_size(8,8) fn unpack(@builtin(global_invocation_id) id:vec3u) {
            let size=textureDimensions(${hits ? 'hits' : 'depths'});
            if(any(id.xy>=size)){return;}
            let i=id.y*size.x+id.x;
            ${output.includes('depth') ? 'depth[i]=textureLoad(depths,id.xy,0);' : ''}
            ${
                hits
                    ? `let hit=textureLoad(hits,id.xy,0);
                let index=hit.${position ? 'w' : 'x'};
                if(index==0u){return;}`
                    : ''
            }
            ${geometry ? 'let t=triangles[index-1u];' : ''}
            ${output.map((k) => writes[k]).join('\n')}
        }`;
    return { code: vertex + unpack, hits, geometry, format, entryPoint: position ? 'hitPosition' : 'hitIndex' };
}

class PixelRenderer extends GpuPipeline implements PreparedPixelRender {
    private triangles?: GPUBuffer;
    private readonly pipelines = new Map<string, Awaited<ReturnType<PixelRenderer['compile']>>>();
    private closed = false;
    private queue = Promise.resolve();

    constructor(
        private device: GPUDevice,
        private count: number,
        private features: RayFeature[],
        private layers: string[],
    ) {
        super();
    }

    async init(words: Uint32Array) {
        const d = this.device;
        if (words.byteLength > Math.min(d.limits.maxBufferSize, d.limits.maxStorageBufferBindingSize))
            throw new RangeError('Render triangles exceed storage limits.');
        await this.submitInErrorScopes(d, 'prepare pixels', () => {
            this.triangles = this.createBuffer(
                d,
                words.byteLength,
                GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
                words,
            );
        });
    }

    private compile(output: PixelOutput) {
        const d = this.device;
        const { code, hits, geometry, format, entryPoint } = pixelShader(output);
        return this.submitInErrorScopes(d, 'compile pixel render', () => {
            const module = d.createShaderModule({ code });
            const raster = d.createRenderPipeline({
                layout: 'auto',
                vertex: { module, entryPoint: 'vertexMain' },
                fragment: hits ? { module, entryPoint, targets: [{ format }] } : undefined,
                depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less-equal' },
            });
            const unpack = d.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'unpack' } });
            return { raster, unpack, geometry, hits, format };
        });
    }

    run<const O extends PixelOutput>(options: PixelView<O>): Promise<RenderPixels<O>>;
    run(options: PixelView) {
        return GpuWorkspace.run(async (gpu) => {
            const pixels = await this.runGpu(gpu, options);
            const { width, height, features, layers } = pixels;
            const result: RenderPixels = { width, height, features, layers };
            for (const key of options.output) Object.assign(result, { [key]: await gpu.read(pixels[key]!) });
            return result;
        }, options.signal);
    }

    runGpu<const O extends PixelOutput>(gpu: GpuWorkspace, options: PixelView<O>): Promise<GpuRenderPixels<O>>;
    runGpu(gpu: GpuWorkspace, options: PixelView) {
        if (this.closed) return Promise.reject(new Error('Pixel renderer disposed.'));
        const next = this.queue.then(() => this.render(gpu, options));
        this.queue = next.then(
            () => {},
            () => {},
        );
        return next;
    }

    async dispose() {
        this.closed = true;
        await this.queue;
        this.triangles?.destroy();
        this.pipelines.clear();
    }

    private async render(gpu: GpuWorkspace, { camera, width, height, signal, output }: PixelView) {
        const d = this.device;
        signal?.throwIfAborted();
        checkDevice(d);
        const matrix = Float32Array.from(camera);
        if (matrix.length !== 16 || !matrix.every(Number.isFinite))
            throw new Error('Expected a finite 4x4 camera matrix.');
        if (![width, height].every((x) => Number.isSafeInteger(x) && x > 0 && x <= d.limits.maxTextureDimension2D))
            throw new RangeError('Invalid pixel dimensions.');
        if (
            !Array.isArray(output) ||
            !output.length ||
            new Set(output).size !== output.length ||
            output.some((k) => typeof k !== 'string' || !Object.prototype.hasOwnProperty.call(attributes, k))
        )
            throw new Error('Expected a nonempty list of unique pixel output attributes.');
        const keys: PixelAttribute[] = [...output].sort();
        const key = keys.join(',');
        let variant = this.pipelines.get(key);
        if (!variant) {
            variant = await this.compile(keys);
            this.pipelines.set(key, variant);
        }
        const { raster, unpack, geometry, hits, format } = variant;
        const resources: (GPUBuffer | GPUTexture)[] = [];
        const outputs: Partial<Record<PixelAttribute, GpuMatrix>> = {};
        try {
            for (const k of keys) {
                const [cols, kind] = attributes[k];
                outputs[k] = await gpu.zeros(width * height, cols, kind);
            }
            signal?.throwIfAborted();
            await this.submitInErrorScopes(d, 'render pixels', () => {
                const view = (format: GPUTextureFormat) => {
                    const texture = d.createTexture({
                        size: [width, height],
                        format,
                        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
                    });
                    resources.push(texture);
                    return texture.createView();
                };
                const hitView = hits ? view(format) : undefined;
                const depth = view('depth32float');
                const transform = this.createBuffer(d, 64, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, matrix);
                resources.push(transform);
                const triangles = { binding: 0, resource: { buffer: this.triangles! } };
                const encoder = d.createCommandEncoder();
                const render = encoder.beginRenderPass({
                    colorAttachments: hitView ? [{ view: hitView, loadOp: 'clear', storeOp: 'store' }] : [],
                    depthStencilAttachment: {
                        view: depth,
                        depthClearValue: 1,
                        depthLoadOp: 'clear',
                        depthStoreOp: outputs.depth ? 'store' : 'discard',
                    },
                });
                render.setPipeline(raster);
                render.setBindGroup(
                    0,
                    d.createBindGroup({
                        layout: raster.getBindGroupLayout(0),
                        entries: [triangles, { binding: 1, resource: { buffer: transform } }],
                    }),
                );
                render.draw(this.count * 3);
                render.end();
                const pass = encoder.beginComputePass();
                pass.setPipeline(unpack);
                pass.setBindGroup(
                    0,
                    d.createBindGroup({
                        layout: unpack.getBindGroupLayout(0),
                        entries: [
                            ...(geometry ? [triangles] : []),
                            ...(hitView ? [{ binding: 2, resource: hitView }] : []),
                            ...(outputs.depth ? [{ binding: 3, resource: depth }] : []),
                            ...keys.map((k, i) => ({
                                binding: i + 4,
                                resource: { buffer: gpu[internal]().storage(outputs[k]!, d) },
                            })),
                        ],
                    }),
                );
                pass.dispatchWorkgroups(Math.ceil(width / 8), Math.ceil(height / 8));
                pass.end();
                d.queue.submit([encoder.finish()]);
            });
            signal?.throwIfAborted();
            checkDevice(d);
            return { width, height, features: this.features, layers: this.layers, ...outputs };
        } catch (error) {
            for (const m of Object.values(outputs)) gpu.release(m);
            throw error;
        } finally {
            for (const r of resources) r.destroy();
        }
    }
}
