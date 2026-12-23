// Projected endpoints and distances are in CSS pixels, independent of device scale.
struct Vertex {
    @builtin(position) position: vec4f,
    @location(0) local: vec2f,
    @location(1) colorPhase: vec4f,
}

@vertex fn vertex(
    @builtin(vertex_index) index: u32,
    @location(0) ends: vec4f,
    @location(1) colorPhase: vec4f,
    @location(2) viewport: vec2f,
) -> Vertex {
    let uv = vec2f(f32(index & 1u), f32(index >> 1u));
    var out: Vertex;
    var point = ends.xy;
    if (colorPhase.w < 0.0) {
        out.local = (uv - 0.5) * 11.0;
        point += out.local;
    } else {
        let edge = ends.zw - ends.xy;
        let tangent = normalize(edge);
        out.local = vec2f(uv.x * length(edge), (uv.y - 0.5) * 5.0);
        point += edge * uv.x + vec2f(-tangent.y, tangent.x) * out.local.y;
    }
    out.position = vec4f(point / viewport * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
    out.colorPhase = colorPhase;
    return out;
}

@fragment fn fragment(in: Vertex) -> @location(0) vec4f {
    let white = vec3f(1);
    let color = in.colorPhase.rgb;
    if (in.colorPhase.w < 0.0) {
        let radius = length(in.local);
        return vec4f(mix(white, color, smoothstep(2.5, 3.5, radius)), 1.0 - smoothstep(4.5, 5.5, radius));
    }
    // Continuous five-pixel dashes with four-pixel gaps, including across corners.
    if ((in.local.x + in.colorPhase.w) % 9.0 >= 5.0) { discard; }
    let distance = abs(in.local.y);
    let halo = smoothstep(0.5, 1.5, distance);
    return vec4f(mix(color, white, halo), (1.0 - halo * 0.15) * (1.0 - smoothstep(1.5, 2.5, distance)));
}
