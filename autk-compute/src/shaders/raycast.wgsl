// Threaded BVH traversal. A leaf packs its first triangle and size into one word.
struct Node { lo:vec3f, skip:u32, hi:vec3f, leaf:u32 }
struct Triangle { a:vec3f, owner:u32, b:vec3f, original:u32, c:vec3f, part:u32 }
struct Hit {
    found:bool, distance:f32, position:vec3f, normal:vec3f,
    featureIndex:u32, triangleIndex:u32, partIndex:u32,
}
struct Params {
    rows:u32, samples:u32, limit:u32, stride:u32,
    near:f32, far:f32, asTarget:u32, distinctFeatures:u32,
}
@group(0) @binding(0) var<storage,read> nodes:array<Node>;
@group(0) @binding(1) var<storage,read> triangles:array<Triangle>;
@group(0) @binding(2) var<storage,read> origins:array<f32>;
@group(0) @binding(3) var<storage,read> directions:array<f32>;
@group(0) @binding(4) var<storage,read> params:Params;
@group(0) @binding(5) var<storage,read_write> result:array<u32>;

fn evaluate(hit:Hit, direction:vec3f, originIndex:u32, directionIndex:u32)->f32 {
    /* CUSTOM */
}

fn intersects(node:Node, o:vec3f, d:vec3f, upper:f32)->bool {
    var lo=params.near;
    var hi=upper;
    for(var i=0u;i<3u;i++){
        if(d[i]==0.0){
            if(o[i]<node.lo[i] || o[i]>node.hi[i]){return false;}
        }else{
            let a=(node.lo[i]-o[i])/d[i];
            let b=(node.hi[i]-o[i])/d[i];
            lo=max(lo,min(a,b));
            hi=min(hi,max(a,b));
        }
    }
    return hi>=lo;
}

fn distanceTo(t:Triangle,o:vec3f,d:vec3f)->f32 {
    let e=t.b-t.a;
    let f=t.c-t.a;
    let p=cross(d,f);
    let det=dot(e,p);
    if(abs(det)<1e-9){return -1.0;}
    let v=o-t.a;
    let u=dot(v,p)/det;
    if(u<0.0 || u>1.0){return -1.0;}
    let q=cross(v,e);
    let w=dot(d,q)/det;
    if(w<0.0 || u+w>1.0){return -1.0;}
    return dot(f,q)/det;
}

// One invocation owns each result row. Keep the nearest K in distance order,
// with stable source and original triangle ordering for coincident surfaces.
fn insertHit(base:u32,ti:u32,dist:f32){
    let t=triangles[ti];
    var count=result[base];
    if(params.distinctFeatures!=0u){
        for(var i=0u;i<count;i++){
            let p=base+2u+i*4u;
            if(result[p]==t.owner){
                let old=bitcast<f32>(result[p+2u]);
                if(old<dist || (old==dist && triangles[result[p+1u]].original<=t.original)){return;}
                count--;
                for(var j=i;j<count;j++){
                    for(var a=0u;a<3u;a++){
                        result[base+2u+4u*j+a]=result[base+6u+4u*j+a];
                    }
                }
                break;
            }
        }
    }
    if(count==params.limit && MULTI){result[base+1u]=1u;}
    var pos=count;
    while(pos>0u){
        let p=base+2u+4u*(pos-1u);
        let old=bitcast<f32>(result[p+2u]);
        let owner=result[p];
        if(old<dist || (old==dist && (owner<t.owner || (owner==t.owner && triangles[result[p+1u]].original<t.original)))){break;}
        if(pos<params.limit){
            for(var a=0u;a<3u;a++){result[p+4u+a]=result[p+a];}
        }
        pos--;
    }
    if(pos<params.limit){
        let slot=base+2u+pos*4u;
        result[slot]=t.owner;
        result[slot+1u]=ti;
        result[slot+2u]=bitcast<u32>(dist);
        result[base]=min(count+1u,params.limit);
    }
}

fn trace(row:u32) {
    let oi=row/params.samples;
    let di=row%params.samples;
    let o=vec3f(origins[oi*3u],origins[oi*3u+1u],origins[oi*3u+2u]);
    var d=vec3f(directions[di*3u],directions[di*3u+1u],directions[di*3u+2u]);
    let base=row*params.stride;
    var upper=params.far;
    if(params.asTarget!=0u){
        d-=o;
        let len=length(d);
        if(len<=params.near){result[base+5u]=bitcast<u32>(evaluate(Hit(),vec3f(0.0),oi,di));return;}
        upper=min(upper,len);
        d/=len;
    }
    var index=0u;
    while(index<arrayLength(&nodes)){
        let node=nodes[index];
        if(!intersects(node,o,d,upper)){index=node.skip;continue;}
        index++;
        let start=node.leaf & 0x0fffffffu;
        let end=start+(node.leaf>>28u);
        for(var i=start;i<end;i++){
            let dist=distanceTo(triangles[i],o,d);
            if(dist<=params.near || dist>upper){continue;}
            insertHit(base,i,dist);
            if(ANY_HIT){index=arrayLength(&nodes);break;}
            if(!MULTI){upper=dist;}
        }
    }
    for(var i=0u;i<result[base];i++){
        let p=base+2u+4u*i;
        let t=triangles[result[p+1u]];
        let dist=bitcast<f32>(result[p+2u]);
        let h=Hit(true,dist,o+d*dist,normalize(cross(t.b-t.a,t.c-t.a)),t.owner,t.original,t.part);
        result[p+3u]=bitcast<u32>(evaluate(h,d,oi,di));
    }
    if(result[base]==0u){
        result[base+5u]=bitcast<u32>(evaluate(Hit(),d,oi,di));
    }
}

@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u,@builtin(num_workgroups) n:vec3u){
    for(var i=id.x;i<params.rows;i+=n.x*64u){trace(i);}
}
