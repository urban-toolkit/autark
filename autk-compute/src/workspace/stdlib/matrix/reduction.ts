import type { GpuWorkspace, GpuMatrix } from '../../workspace';
import { bindings } from '../../runtime/execution';
import { size } from '../../runtime/buffers';

export type Reduction = 'sum' | 'mean' | 'min' | 'max' | 'count' | 'any' | 'all';
/** @inline */
export type ReductionGroups =
    { labels: GpuMatrix; count: number; fallback?: GpuMatrix } | { offsets: GpuMatrix; members: GpuMatrix };

/** Column reductions. Labels may be outputs from an earlier GPU pass. */
export function reduce(
    gpu: GpuWorkspace,
    x: GpuMatrix,
    op: Reduction,
    groups: ReductionGroups | undefined,
    jobs: number,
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
        min: ['bitcast<f32>(0x7f7fffffu)', 'min(a,b)'],
        max: ['-bitcast<f32>(0x7f7fffffu)', 'max(a,b)'],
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

    const tiles = Math.min(Math.ceil(x.rows / (fixed ? rows : 1) / 512), Math.max(1, Math.floor(jobs / cells)), 1024);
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
        const shader = `${bindings(data, outputKind)}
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
        return gpu.dispatch({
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
        gpu.release(pairs);
        return merged;
    });
}
