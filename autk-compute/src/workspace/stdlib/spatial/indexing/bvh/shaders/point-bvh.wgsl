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
        var node:Node;
        node.skip=skip;
        if(span==1u){
            let first=min(j*LEAF_SIZE,arrayLength(&order));
            let end=min(first+LEAF_SIZE,arrayLength(&order));
            node.leaf=first|((end-first)<<28u);
            for(var axis=0u;axis<AXES;axis++){
                var lo=bitcast<f32>(0x7f7fffffu);
                var hi=-lo;
                for(var i=first;i<end;i++){
                    let p=points[order[i]*DIM+axis];
                    lo=min(lo,p);
                    hi=max(hi,p);
                }
                node.lo[axis]=lo;
                node.hi[axis]=hi;
            }
        }else{
            let left=nodes[slot+1u];
            let right=nodes[slot+span];
            for(var axis=0u;axis<AXES;axis++){
                node.lo[axis]=min(left.lo[axis],right.lo[axis]);
                node.hi[axis]=max(left.hi[axis],right.hi[axis]);
            }
        }
        nodes[slot]=node;
    }
}
