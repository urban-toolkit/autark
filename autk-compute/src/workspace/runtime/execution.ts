import { isFeatureStorage } from '../stdlib/data/feature-order';
import { GpuBuffers, type GpuMatrix, size } from './buffers';

export interface Kernel {
    inputs: readonly GpuMatrix[];
    rows: number;
    cols: number;
    /** WGSL returning one f32 or u32 per cell. Inputs are arrays x0, x1, ... */
    body: string;
    kind?: GpuMatrix['kind'];
}

export function bindings(inputs: readonly GpuMatrix[], kind: GpuMatrix['kind']) {
    return (
        inputs.map((x, i) => `@group(0) @binding(${i}) var<storage, read> x${i}: array<${x.kind}>;`).join('\n') +
        `\n@group(0) @binding(${inputs.length}) var<storage, read_write> outputData: array<${kind}>;`
    );
}

/** Shared kernel dispatch and queue submission for a workspace. */
export abstract class GpuExecution extends GpuBuffers {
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
        return this.pass({ shader, workgroups, bindings: [...inputs, ...outputs], writable: outputs });
    }

    /** Run a complete WGSL kernel with group 0 input bindings followed by one output. */
    async dispatch(kernel: Omit<Kernel, 'body'> & { shader: string; workgroups: number }): Promise<GpuMatrix> {
        this.check();
        const { shader, inputs, rows, cols, kind = 'f32', workgroups } = kernel;
        const out = await this.zeros(rows, cols, kind);
        try {
            await this.pass({ shader, workgroups, bindings: [...inputs, out], writable: [out] });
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
        writable = [],
        entryPoint = 'main',
    }: {
        shader: string;
        workgroups: number;
        bindings: readonly GpuMatrix[];
        /** When reading identified data, list the numerical destinations explicitly.
         * WebGPU enforces read-only access to feature values, offsets and topology. */
        writable?: readonly GpuMatrix[];
        entryPoint?: string;
    }) {
        this.check();
        // A raw pass can write any binding. Use a device-enforced layout for
        // feature storage, even if this shader was already cached for raw arrays.
        const access = bindings.some(isFeatureStorage) ? bindings.map(m => writable.includes(m)) : undefined;
        if (access && writable.some(isFeatureStorage))
            throw new Error('Identified feature storage is read-only. Use mapRows to derive new values.');
        const key = (access ? access.map(Number).join('') : 'auto') + '\n' + entryPoint + '\n' + shader;
        const device = this.device;
        if (
            !Number.isSafeInteger(workgroups) ||
            workgroups < 1 ||
            workgroups > device.limits.maxComputeWorkgroupsPerDimension
        )
            throw new RangeError('Invalid GPU dispatch size.');
        if (bindings.length > device.limits.maxStorageBuffersPerShaderStage)
            throw new Error('Too many storage buffers.');
        // Resolve handles now. A later pass may reclaim their storage before submission.
        const entries = bindings.map((matrix, binding) => ({
            binding,
            resource: { buffer: this.bindStorage(matrix), size: matrix.rows * matrix.cols * 4 },
        }));
        const encode = (encoder: GPUCommandEncoder) => {
            let pipeline = this.pipelines.get(key);
            if (!pipeline) {
                const layout = access && device.createBindGroupLayout({
                    entries: access.map((write, binding) => ({
                        binding,
                        visibility: GPUShaderStage.COMPUTE,
                        buffer: { type: write ? 'storage' : 'read-only-storage' },
                    })),
                });
                pipeline = device.createComputePipeline({
                    layout: layout ? device.createPipelineLayout({ bindGroupLayouts: [layout] }) : 'auto',
                    compute: { module: device.createShaderModule({ code: shader }), entryPoint },
                });
                this.pipelines.set(key, pipeline);
            }

            const group = device.createBindGroup({
                layout: pipeline.getBindGroupLayout(0),
                entries,
            });
            const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline);
            pass.setBindGroup(0, group);
            pass.dispatchWorkgroups(workgroups);
            pass.end();
        };
        if (this.commands) {
            this.commands.record(encode);
            if (this.commands.full) await this.flush();
            return;
        }
        await this.submitInErrorScopes(device, 'dispatch', () => {
            const encoder = device.createCommandEncoder();
            encode(encoder);
            device.queue.submit([encoder.finish()]);
        }).catch((error) => {
            this.pipelines.delete(key);
            throw error;
        });
        this.check();
    }

    /** Numerical element map. For feature outputs, use mapRows or mapFeatures. */
    map(kernel: Kernel) {
        return this.mapCells(kernel);
    }

    protected mapCells(kernel: Kernel, helper = '') {
        const { inputs, rows, cols, body, kind = 'f32' } = kernel;
        const groups = Math.min(Math.ceil(size(rows, cols) / 64), this.device.limits.maxComputeWorkgroupsPerDimension);
        const shader = `${bindings(inputs, kind)}
            ${helper}
            fn valueAt(i:u32, row:u32, col:u32) -> ${kind} { ${body} }
            @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
                ${inputs.map((_, i) => `_ = x${i}[0];`).join('\n')}
                for(var i=id.x; i<${rows * cols}u; i+=${groups * 64}u) {
                    outputData[i]=valueAt(i,i/${cols}u,i%${cols}u);
                }
            }`;
        return this.dispatch({ ...kernel, shader, workgroups: groups });
    }
}
