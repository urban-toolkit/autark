// At level d there are 2^d subtrees, each covering span leaves. Count the
// right turns on the root-to-node path to compute the preorder address.
@group(0) @binding(0) var<storage,read> points:array<f32>;
@group(0) @binding(1) var<storage,read> order:array<u32>;
@group(0) @binding(2) var<storage,read_write> nodes:array<Node>;
@group(0) @binding(3) var<storage,read> level:vec2u;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u,@builtin(num_workgroups) groups:vec3u){
    let depth=level.x;
    let span=level.y;
    for(var j=id.x;j<(1u<<depth);j+=groups.x*64u){
        let slot=depth+2u*span*j-countOneBits(j);
        let skip=slot+2u*span-1u;
        if(span==1u){
            let first=min(j*LEAF_SIZE,arrayLength(&order));
            let end=min(first+LEAF_SIZE,arrayLength(&order));
            var lo=vec3f(bitcast<f32>(0x7f7fffffu));
            var hi=-lo;
            for(var i=first;i<end;i++){
                let offset=order[i]*DIM;
                var p=vec3f(points[offset],points[offset+1u],0.0);
                if(DIM==3u){p.z=points[offset+2u];}
                lo=min(lo,p);
                hi=max(hi,p);
            }
            nodes[slot]=Node(lo,skip,hi,first|((end-first)<<28u));
        }else{
            let left=nodes[slot+1u];
            let right=nodes[slot+span];
            nodes[slot]=Node(min(left.lo,right.lo),skip,max(left.hi,right.hi),0u);
        }
    }
}
