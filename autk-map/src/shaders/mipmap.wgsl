@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var linear: sampler;

struct Vertex {
    @builtin(position) position: vec4f,
    @location(0) uv: vec2f,
}

/** One triangle over the whole target. */
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
    let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
    return Vertex(vec4f(corner * vec2f(2, -2) + vec2f(-1, 1), 0, 1), corner);
}

/** Between four pixels of the source, the sampler returns their mean. */
@fragment fn fragment(in: Vertex) -> @location(0) vec4f {
    return textureSampleLevel(source, linear, in.uv, 0);
}
