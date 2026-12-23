import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export interface SortOptions {
    /** Sort rows by this zero-based column. Defaults to the first column. */
    column?: number;
    order?: 'asc' | 'desc';
}

const block = 128;

// Stable parallel merge sort. Rank each row within the opposite sorted run by binary
// search. The original index breaks ties, so every output slot has exactly one writer.
export async function argsort(gpu: GpuWorkspace, x: GpuMatrix, { column = 0, order = 'asc' }: SortOptions) {
    if (!Number.isInteger(column) || column < 0 || column >= x.cols || !['asc', 'desc'].includes(order))
        throw new Error('Expected a valid sort column and asc or desc order.');
    const { rows, cols, kind } = x;
    const less = `
        @group(0) @binding(0) var<storage,read> values:array<${kind}>;
        fn before(a:u32,b:u32)->bool{
            if(a>=${rows}u || b>=${rows}u){return a<b;}
            let x=values[a*${cols}u+${column}u];
            let y=values[b*${cols}u+${column}u];
            return x ${order === 'asc' ? '<' : '>'} y || (x==y && a<b);
        }`;
    const workgroups = Math.min(65535, Math.ceil(rows / block));
    let current = await gpu.dispatch({
        inputs: [x],
        rows,
        cols: 1,
        kind: 'u32',
        workgroups,
        shader: `${less}
        @group(0) @binding(1) var<storage,read_write> ids:array<u32>;
        var<workgroup> tile:array<u32,${block}>;
        @compute @workgroup_size(${block}) fn main(@builtin(workgroup_id) group:vec3u,
            @builtin(local_invocation_index) lane:u32, @builtin(num_workgroups) groups:vec3u){
            for(var base=group.x*${block}u;base<${rows}u;base+=groups.x*${block}u){
                tile[lane]=base+lane;
                workgroupBarrier();
                for(var width=2u;width<=${block}u;width*=2u){
                    for(var step=width/2u;step>0u;step/=2u){
                        let other=lane^step;
                        if(lane<other){
                            let a=tile[lane];let b=tile[other];
                            if(before(b,a)==((lane&width)==0u)){tile[lane]=b;tile[other]=a;}
                        }
                        workgroupBarrier();
                    }
                }
                if(base+lane<${rows}u){ids[base+lane]=tile[lane];}
                workgroupBarrier();
            }
        }`,
    });
    if (rows <= block) return current;
    let next = await gpu.zeros(rows, 1, 'u32');
    for (let width = block; width < rows; width *= 2) {
        const size = await gpu.upload(new Uint32Array([width]));
        await gpu.pass({
            workgroups,
            bindings: [x, current, next, size],
            writable: [next],
            shader: `${less}
            @group(0) @binding(1) var<storage,read> ids:array<u32>;
            @group(0) @binding(2) var<storage,read_write> merged:array<u32>;
            @group(0) @binding(3) var<storage,read> width:u32;
            @compute @workgroup_size(${block}) fn main(@builtin(global_invocation_id) id:vec3u){
                for(var i=id.x;i<${rows}u;i+=${workgroups * block}u){
                    let start=(i/width)*width;
                    let other=start^width;
                    var lo=other;
                    var hi=min(other+width,${rows}u);
                    let key=ids[i];
                    while(lo<hi){
                        let mid=(lo+hi)/2u;
                        if(before(ids[mid],key)){lo=mid+1u;}else{hi=mid;}
                    }
                    merged[min(start,other)+(i-start)+(lo-other)]=key;
                }
            }`,
        });
        gpu.release(size);
        [current, next] = [next, current];
    }
    return current;
}
