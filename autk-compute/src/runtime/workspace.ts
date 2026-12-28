import { GpuPipeline } from '../compute-pipeline';
import { checkDevice, getSharedGpuDevice } from '../device-manager';

// The part of main's workspace (workspace/workspace.ts, runtime/buffers.ts, runtime/execution.ts) that its directional
// and ray pipelines use, with main's names. Main's nested scopes, command sequences and numerical library are left out.

// Only sibling engines can adopt storage or manage a long-lived scene workspace.
export const internal = Symbol('compute runtime');

export interface GpuMatrix {
    readonly rows: number;
    readonly cols: number;
    readonly kind: 'f32' | 'u32';
}
type Data = Float32Array | Uint32Array;
export interface Kernel {
    inputs: readonly GpuMatrix[];
    rows: number;
    cols: number;
    kind?: GpuMatrix['kind'];
}

function size(rows: number, cols: number) {
    if (![rows, cols].every((n) => Number.isSafeInteger(n) && n > 0) || rows * cols > 0xffffffff)
        throw new RangeError('Expected a nonempty matrix with u32 indices.');
    return rows * cols;
}

/** Request-local ownership. Kernels submit in queue order without intermediate host copies. */
export class GpuWorkspace extends GpuPipeline {
    private readonly buffers = new Map<GpuMatrix, GPUBuffer>();
    private readonly pipelines = new Map<string, GPUComputePipeline>();
    private closed = false;
    private constructor(
        private device: GPUDevice,
        private signal?: AbortSignal,
    ) {
        super();
    }

    static async run<T>(execute: (gpu: GpuWorkspace) => Promise<T>, signal?: AbortSignal): Promise<T> {
        signal?.throwIfAborted();
        const gpu = new GpuWorkspace(await getSharedGpuDevice(), signal);
        try {
            const result = await execute(gpu);
            gpu.check();
            return result;
        } finally {
            gpu[internal]().close();
        }
    }

    static async [internal]() {
        return new GpuWorkspace(await getSharedGpuDevice());
    }

    [internal]() {
        return {
            storage: (matrix: GpuMatrix, device: GPUDevice) => {
                if (device !== this.device) throw new Error('GPU device changed.');
                return this.buffer(matrix);
            },
            transfer: (matrix: GpuMatrix, destination: GpuWorkspace) => {
                destination.check();
                if (destination.device !== this.device) throw new Error('GPU device changed.');
                destination.buffers.set(matrix, this.buffer(matrix));
                this.buffers.delete(matrix);
            },
            close: () => {
                this.closed = true;
                for (const buffer of this.buffers.values()) buffer.destroy();
                this.buffers.clear();
                this.pipelines.clear();
            },
        };
    }

    /** Allocate cleared matrix storage without uploading a JavaScript array. */
    async zeros(rows: number, cols = 1, kind: GpuMatrix['kind'] = 'f32') {
        this.check();
        return this.submitInErrorScopes(this.device, 'allocate', () => this.allocate(rows, cols, kind));
    }

    private check() {
        this.signal?.throwIfAborted();
        checkDevice(this.device);
        if (this.closed) throw new Error('GPU workspace has expired.');
    }

    private buffer(matrix: GpuMatrix) {
        this.check();
        const buffer = this.buffers.get(matrix);
        if (!buffer) throw new Error('Released or foreign GPU matrix.');
        return buffer;
    }

    private allocate(rows: number, cols: number, kind: GpuMatrix['kind'], data?: Data) {
        const bytes = size(rows, cols) * 4;
        const limits = this.device.limits;
        if (bytes > Math.min(limits.maxBufferSize, limits.maxStorageBufferBindingSize))
            throw new RangeError('Matrix exceeds GPU storage limits.');
        const handle = Object.freeze({ rows, cols, kind });
        this.buffers.set(
            handle,
            this.createBuffer(
                this.device,
                bytes,
                GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
                data,
            ),
        );
        return handle;
    }

    async upload(data: Data, cols = 1): Promise<GpuMatrix> {
        this.check();
        return this.submitInErrorScopes(this.device, 'upload', () =>
            this.allocate(data.length / cols, cols, data instanceof Uint32Array ? 'u32' : 'f32', data),
        );
    }

    release(matrix: GpuMatrix) {
        this.buffer(matrix).destroy();
        this.buffers.delete(matrix);
    }

    async read(matrix: GpuMatrix): Promise<Data> {
        const source = this.buffer(matrix);
        const device = this.device;
        let staging: GPUBuffer | undefined;
        try {
            const copy = await this.submitInErrorScopes(device, 'read', () => {
                staging = this.createStagingBuffer(device, source.size);
                const encoder = device.createCommandEncoder();
                encoder.copyBufferToBuffer(source, 0, staging, 0, source.size);
                device.queue.submit([encoder.finish()]);
                return staging;
            });
            const result = await this.mapReadBuffer<Data>(copy, matrix.kind === 'u32' ? Uint32Array : Float32Array);
            this.check();
            return result;
        } finally {
            staging?.destroy();
        }
    }

    /** Scatter into u32 matrices with WGSL atomics. Each invocation receives a row index. */
    async scatter({
        inputs,
        outputs,
        rows,
        body,
    }: {
        inputs: readonly GpuMatrix[];
        outputs: readonly GpuMatrix[];
        rows: number;
        body: string;
    }) {
        if (!outputs.length || outputs.some((x) => x.kind !== 'u32'))
            throw new Error('Expected u32 scatter destinations.');
        const workgroups = Math.min(Math.ceil(size(rows, 1) / 64), this.device.limits.maxComputeWorkgroupsPerDimension);
        const read = inputs.map((x, i) => `@group(0) @binding(${i}) var<storage, read> x${i}:array<${x.kind}>;`);
        const write = outputs.map(
            (_, i) => `@group(0) @binding(${i + inputs.length}) var<storage,read_write> out${i}:array<atomic<u32>>;`,
        );
        const shader = `${[...read, ...write].join('\n')}
            fn applyRow(row:u32) { ${body} }
            @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
                ${inputs.map((_, i) => `_ = arrayLength(&x${i});`).join('\n')}
                ${outputs.map((_, i) => `_ = arrayLength(&out${i});`).join('\n')}
                for(var i=id.x;i<${rows}u;i+=${workgroups * 64}u){applyRow(i);}
            }`;
        return this.pass({ shader, workgroups, bindings: [...inputs, ...outputs] });
    }

    /** Run a complete WGSL kernel with group 0 input bindings followed by one output. */
    async dispatch(kernel: Kernel & { shader: string; workgroups: number }): Promise<GpuMatrix> {
        const { shader, inputs, rows, cols, kind = 'f32', workgroups } = kernel;
        const out = await this.zeros(rows, cols, kind);
        try {
            await this.pass({ shader, workgroups, bindings: [...inputs, out] });
            return out;
        } catch (error) {
            if (this.buffers.has(out)) this.release(out);
            throw error;
        }
    }

    /** Dispatch a named WGSL entry point over existing storage bindings in group zero. */
    async pass({
        shader,
        workgroups,
        bindings,
        entryPoint = 'main',
    }: {
        shader: string;
        workgroups: number;
        bindings: readonly GpuMatrix[];
        entryPoint?: string;
    }) {
        this.check();
        const key = entryPoint + '\n' + shader;
        const device = this.device;
        if (
            !Number.isSafeInteger(workgroups) ||
            workgroups < 1 ||
            workgroups > device.limits.maxComputeWorkgroupsPerDimension
        )
            throw new RangeError('Invalid GPU dispatch size.');
        if (bindings.length > device.limits.maxStorageBuffersPerShaderStage)
            throw new Error('Too many storage buffers.');
        await this.submitInErrorScopes(device, 'dispatch', () => {
            let pipeline = this.pipelines.get(key);
            if (!pipeline) {
                pipeline = device.createComputePipeline({
                    layout: 'auto',
                    compute: { module: device.createShaderModule({ code: shader }), entryPoint },
                });
                this.pipelines.set(key, pipeline);
            }
            const group = device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries: bindings.map((matrix, binding) => ({ binding, resource: { buffer: this.buffer(matrix) } })),
            });
            const encoder = device.createCommandEncoder();
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(workgroups);
            pass.end();
            device.queue.submit([encoder.finish()]);
        }).catch((error) => {
            this.pipelines.delete(key);
            throw error;
        });
        this.check();
    }

    /** Scan packed observations per row, least significant bit first. Out-of-range
     * indices break a run. Output columns are count, prefix, longest and suffix. */
    async orderedRuns(bits: GpuMatrix, order: GpuMatrix) {
        if (bits.kind !== 'u32' || order.kind !== 'u32' || order.cols !== 1)
            throw new Error('Expected packed u32 masks and a u32 sequence.');
        const result = await this.zeros(bits.rows, 4, 'u32');
        await this.scatter({
            inputs: [bits, order],
            outputs: [result],
            rows: bits.rows,
            body: `
            var total=0u;var prefix=0u;var longest=0u;var run=0u;
            for(var i=0u;i<${order.rows}u;i++){
                let j=x1[i];
                if(j/32u<${bits.cols}u && (x0[row*${bits.cols}u+j/32u] & (1u<<(j%32u)))!=0u){
                    total++;
                    run++;
                    longest=max(longest,run);
                    if(prefix==i){prefix++;}
                }else{run=0u;}
            }
            atomicStore(&out0[row*4u],total);
            atomicStore(&out0[row*4u+1u],prefix);
            atomicStore(&out0[row*4u+2u],longest);
            atomicStore(&out0[row*4u+3u],run);`,
        });
        return result;
    }
}
