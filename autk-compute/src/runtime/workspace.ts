import { GpuPipeline } from '../compute-pipeline';
import { checkDevice, getSharedGpuDevice } from '../device-manager';

// Only sibling engines can adopt storage or manage a long-lived scene workspace.
export const internal = Symbol('compute runtime');

export type Reduction = 'sum' | 'mean' | 'min' | 'max' | 'count' | 'any' | 'all';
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
    /** WGSL returning one f32 or u32 per cell. Inputs are arrays x0, x1, ... */
    body: string;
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

    /** Run a complete WGSL kernel with group 0 input bindings followed by one output. */
    async dispatch(kernel: Omit<Kernel, 'body'> & { shader: string; workgroups: number }): Promise<GpuMatrix> {
        this.check();
        const { shader, inputs, rows, cols, kind = 'f32', workgroups } = kernel;
        const out = await this.submitInErrorScopes(this.device, 'allocate', () => this.allocate(rows, cols, kind));
        try {
            await this.pass({ shader, workgroups, bindings: [...inputs, out] });
            return out;
        } catch (error) {
            this.buffers.get(out)?.destroy();
            this.buffers.delete(out);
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

    private bindings(inputs: readonly GpuMatrix[], kind: GpuMatrix['kind']) {
        return (
            inputs.map((x, i) => `@group(0) @binding(${i}) var<storage, read> x${i}: array<${x.kind}>;`).join('\n') +
            `\n@group(0) @binding(${inputs.length}) var<storage, read_write> outputData: array<${kind}>;`
        );
    }

    /** Row-major element map. The body can index any input, including a related feature set. */
    map(kernel: Kernel) {
        const { inputs, rows, cols, body, kind = 'f32' } = kernel;
        const groups = Math.min(Math.ceil(size(rows, cols) / 64), this.device.limits.maxComputeWorkgroupsPerDimension);
        const shader = `${this.bindings(inputs, kind)}
            fn valueAt(i:u32, row:u32, col:u32) -> ${kind} { ${body} }
            @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
                ${inputs.map((_, i) => `_ = x${i}[0];`).join('\n')}
                for(var i=id.x; i<${rows * cols}u; i+=${groups * 64}u) {
                    outputData[i]=valueAt(i,i/${cols}u,i%${cols}u);
                }
            }`;
        return this.dispatch({ ...kernel, shader, workgroups: groups });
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

    transpose(x: GpuMatrix) {
        return this.map({
            inputs: [x],
            rows: x.cols,
            cols: x.rows,
            kind: x.kind,
            body: `return x0[col*${x.cols}u+row];`,
        });
    }

    multiply(a: GpuMatrix, b: GpuMatrix) {
        if (a.kind !== 'f32' || b.kind !== 'f32' || a.cols !== b.rows)
            throw new Error('Expected compatible f32 matrices.');
        return this.map({
            inputs: [a, b],
            rows: a.rows,
            cols: b.cols,
            body: `
            var sum=0.0;
            for(var k=0u;k<${a.cols}u;k++){sum+=x0[row*${a.cols}u+k]*x1[k*${b.cols}u+col];}
            return sum;`,
        });
    }

    /** Column reductions. Labels may be outputs from an earlier GPU pass. */
    reduce(
        x: GpuMatrix,
        op: Reduction,
        groups?:
            { labels: GpuMatrix; count: number; fallback?: GpuMatrix } | { offsets: GpuMatrix; members: GpuMatrix },
    ) {
        const dynamic = groups && 'labels' in groups ? groups : undefined;
        const fixed = groups && 'offsets' in groups ? groups : undefined;
        const rows = dynamic?.count ?? (fixed ? fixed.offsets.rows - 1 : 1);
        const cells = size(rows, x.cols);
        if (
            fixed &&
            (fixed.offsets.kind !== 'u32' ||
                fixed.members.kind !== 'u32' ||
                fixed.offsets.cols !== 1 ||
                fixed.members.cols !== 1)
        )
            throw new Error('Expected u32 membership vectors.');
        if (
            x.kind !== 'f32' ||
            (dynamic && (dynamic.labels.rows !== x.rows || dynamic.labels.cols !== 1 || dynamic.labels.kind !== 'u32'))
        )
            throw new Error('Expected f32 values and one u32 group label per row.');
        const fallback = dynamic?.fallback;
        if (fallback && (fallback.kind !== 'f32' || fallback.cols !== x.cols || fallback.rows !== rows))
            throw new Error('Invalid fallback shape.');
        const inputs = [
            x,
            ...(dynamic ? [dynamic.labels] : fixed ? [fixed.offsets, fixed.members] : []),
            ...(fallback ? [fallback] : []),
        ];
        const operators: Record<Reduction, [string, string]> = {
            sum: ['0.0', 'a+b'],
            mean: ['0.0', 'a+b'],
            min: ['3.402823e38', 'min(a,b)'],
            max: ['-3.402823e38', 'max(a,b)'],
            count: ['0.0', 'a+b'],
            any: ['0.0', 'max(a,b)'],
            all: ['1.0', 'min(a,b)'],
        };
        if (!Object.prototype.hasOwnProperty.call(operators, op)) throw new Error('Unknown reduction.');
        const [initial, combine] = operators[op];
        const kind = op === 'count' ? 'u32' : 'f32';
        if (fallback && kind === 'u32') throw new Error('Count has no fallback.');
        // Large groups need more than one workgroup per column. Each tile emits
        // a partial value and an exact u32 count. Merge those pairs on the device.
        const jobs = this.device.limits.maxComputeWorkgroupsPerDimension;
        const tiles = Math.min(
            Math.ceil(x.rows / (fixed ? rows : 1) / 512),
            Math.max(1, Math.floor(jobs / cells)),
            1024,
        );
        const pass = (pairs?: GpuMatrix) => {
            const first = !pairs && tiles > 1;
            const total = first ? cells * tiles : cells;
            const workgroups = Math.min(total, jobs);
            const data = pairs ? [pairs] : inputs.slice(0, fallback ? -1 : undefined);
            const useFallback = !first && fallback;
            if (useFallback) data.push(fallback);
            const outputKind = first ? 'u32' : kind;
            const accumulate = pairs
                ? `
                for(var j=lane;j<${tiles}u;j+=64u){
                    let p=(cell*${tiles}u+j)*2u;
                    v=merge(v,bitcast<f32>(x0[p]));
                    n+=x0[p+1u];
                }`
                : `
                for(var j=${fixed ? 'x1[group]' : '0u'}+tile*64u+lane;j<${fixed ? 'x1[group+1u]' : x.rows + 'u'};j+=${64 * tiles}u){
                    ${dynamic ? 'if(x1[j]!=group){continue;}' : ''}
                    let value=x0[${fixed ? 'x2[j]' : 'j'}*${x.cols}u+col];
                    v=merge(v,${op === 'any' || op === 'all' ? 'select(0.0,1.0,value!=0.0)' : 'value'});
                    n++;
                }`;
            const finish = first
                ? `
                outputData[job*2u]=bitcast<u32>(partial[0]);
                outputData[job*2u+1u]=counts[0];`
                : `
                let combined=${op === 'count' ? 'counts[0]' : op === 'mean' ? 'partial[0]/f32(max(1u,counts[0]))' : 'partial[0]'};
                outputData[cell]=${useFallback ? 'select(x' + (data.length - 1) + '[cell],combined,counts[0]>0u)' : 'combined'};`;
            const shader = `${this.bindings(data, outputKind)}
                var<workgroup> partial:array<f32,64>;
                var<workgroup> counts:array<u32,64>;
                fn merge(a:f32,b:f32)->f32{return ${combine};}
                @compute @workgroup_size(64)
                fn main(@builtin(workgroup_id) wid:vec3u,@builtin(local_invocation_index) lane:u32){
                    _ = x0[0];
                    for(var job=wid.x;job<${total}u;job+=${workgroups}u){
                        let cell=job/${first ? tiles : 1}u;
                        let tile=job%${first ? tiles : 1}u;
                        let group=cell/${x.cols}u;
                        let col=cell%${x.cols}u;
                        var v:f32=${initial};
                        var n=0u;
                        ${accumulate}
                        partial[lane]=v;counts[lane]=n;
                        workgroupBarrier();
                        for(var step=32u;step>0u;step/=2u){
                            if(lane<step){
                                partial[lane]=merge(partial[lane],partial[lane+step]);
                                counts[lane]+=counts[lane+step];
                            }
                            workgroupBarrier();
                        }
                        if(lane==0u){ ${finish} }
                        workgroupBarrier();
                    }
                }`;
            return this.dispatch({
                inputs: data,
                rows: first ? total : rows,
                cols: first ? 2 : x.cols,
                kind: outputKind,
                shader,
                workgroups,
            });
        };
        if (tiles === 1) return pass();
        return pass().then(async (pairs) => {
            const merged = await pass(pairs);
            this.release(pairs);
            return merged;
        });
    }
}
