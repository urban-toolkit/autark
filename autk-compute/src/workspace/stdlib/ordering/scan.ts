import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export interface ScanOptions {
    /** Exclude the current element from its prefix sum. Defaults to false. */
    exclusive?: boolean;
}

const block = 128;

// Scan independent blocks, scan their totals recursively, then add the block offsets.
// Saturation is reserved for sizes so a dense graph cannot silently wrap its offsets.
export async function scan(
    gpu: GpuWorkspace,
    x: GpuMatrix,
    { exclusive = false }: ScanOptions,
    saturate = false,
): Promise<GpuMatrix> {
    if (x.cols !== 1) throw new Error('Expected a column vector for scan.');
    const { rows, kind } = x;
    const blocks = Math.ceil(rows / block);
    const totals = await gpu.zeros(blocks, 1, kind);
    const partial = await gpu.zeros(rows, 1, kind);
    const workgroups = Math.min(65535, blocks);
    const add = saturate ? 'min(a,0xffffffffu-b)+b' : 'a+b';
    await gpu.pass({
        workgroups,
        bindings: [x, partial, totals],
        writable: [partial, totals],
        shader: `
        @group(0) @binding(0) var<storage,read> values:array<${kind}>;
        @group(0) @binding(1) var<storage,read_write> prefix:array<${kind}>;
        @group(0) @binding(2) var<storage,read_write> totals:array<${kind}>;
        var<workgroup> tile:array<${kind},${block}>;
        fn add(a:${kind},b:${kind})->${kind}{return ${add};}
        @compute @workgroup_size(${block}) fn main(@builtin(workgroup_id) group:vec3u,
                @builtin(local_invocation_index) lane:u32, @builtin(num_workgroups) groups:vec3u){
            for(var t=group.x;t<arrayLength(&totals);t+=groups.x){
                let i=t*${block}u+lane;
                var v=${kind}(0);
                if(i<arrayLength(&values)){v=values[i];}
                tile[lane]=v;
                workgroupBarrier();
                for(var stride=1u;stride<${block}u;stride*=2u){
                    if(lane>=stride){v=add(tile[lane-stride],v);}
                    workgroupBarrier();
                    tile[lane]=v;
                    workgroupBarrier();
                }
                if(i<arrayLength(&values)){
                    prefix[i]=${exclusive ? `select(${kind}(0),tile[max(lane,1u)-1u],lane>0u)` : 'v'};
                }
                if(lane==${block - 1}u){totals[t]=v;}
                workgroupBarrier();
            }
        }`,
    });
    if (blocks === 1) return partial;
    const offsets = await scan(gpu, totals, { exclusive: true }, saturate);
    return gpu.map({
        inputs: [partial, offsets],
        rows,
        cols: 1,
        kind,
        body: `
        let a=x0[i]; let b=x1[i/${block}u]; return ${add};`,
    });
}

// Read only the final offset when WebGPU needs an exact output allocation.
export async function outputSize(gpu: GpuWorkspace, offsets: GpuMatrix) {
    const last = await gpu.map({
        inputs: [offsets],
        rows: 1,
        cols: 1,
        kind: 'u32',
        body: 'return x0[arrayLength(&x0)-1u];',
    });
    const [count] = await gpu.read(last);
    if (count === 0xffffffff) throw new RangeError('Result exceeds u32 storage limits.');
    return count;
}
