struct Triangle { a:vec3f, owner:u32, b:vec3f, layer:u32, c:vec3f, part:u32 }
@group(0) @binding(0) var<storage, read> triangles:array<Triangle>;
@group(0) @binding(1) var<uniform> camera:mat4x4f;

struct Vertex {
    @builtin(position) clip:vec4f,
    @location(0) local:vec3f,
    @location(1) @interpolate(flat) triangle:u32,
}
@vertex fn vertexMain(@builtin(vertex_index) i:u32) -> Vertex {
    let t=triangles[i/3u];
    let p=select(select(t.a,t.b,i%3u==1u),t.c,i%3u==2u);
    return Vertex(camera*vec4f(p,1.0),p,i/3u+1u);
}

@fragment fn hitPosition(v:Vertex) -> @location(0) vec4u {
    return vec4u(bitcast<vec3u>(v.local), v.triangle);
}

@fragment fn hitIndex(v:Vertex) -> @location(0) u32 {
    return v.triangle;
}
