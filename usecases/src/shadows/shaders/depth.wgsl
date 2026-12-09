struct Points { values: array<vec4f> };
struct Results { values: array<u32> };
struct Options { bias: f32 };
@group(0) @binding(0) var shadowMap: texture_depth_2d;
@group(0) @binding(1) var<storage, read> points: Points;
@group(0) @binding(2) var<storage, read_write> results: Results;
@group(0) @binding(3) var<uniform> options: Options;

@vertex fn vertexMain(@location(0) position: vec3f) -> @builtin(position) vec4f {
    return vec4f(position, 1.0);
}

@compute @workgroup_size(64) fn computeMain(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&points.values)) { return; }
    let point = points.values[id.x];
    let depth = textureLoad(shadowMap, vec2i(point.xy), 0);
    results.values[id.x] = select(0u, 1u, point.z > depth + options.bias);
}
