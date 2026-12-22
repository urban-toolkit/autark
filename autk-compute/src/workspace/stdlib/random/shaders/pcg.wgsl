// PCG3D integer mixer (Jarzynski and Olano). Coordinates identify a draw,
// a stream and a seed. No mutable state is shared between invocations.
@group(0) @binding(0) var<storage,read> params:array<u32>;
fn sampleWord(draw:u32, stream:u32)->u32 {
    var v = vec3u(draw, params[1] + stream, params[0]) * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v ^= v >> vec3u(16u);
    v.x += v.y * v.z;
    return v.x;
}
