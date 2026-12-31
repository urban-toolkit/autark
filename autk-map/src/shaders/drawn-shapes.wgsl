// Projected points and distances are in the canvas's CSS pixels, independent of device scale.
// Kinds of instances, as in drawn-shapes.ts: a boundary and an area are dashed lines and the lens a solid one, the
// boundary and the lens with a white halo.
const AREA = 1.0;
const ARROW = 2.0;
const MARKER = 3.0;
const FILL = 4.0;
const LENS = 5.0;

struct Vertex {
    @builtin(position) position: vec4f,
    @location(0) local: vec2f,
    @location(1) @interpolate(flat) color: vec4f,
    @location(2) @interpolate(flat) kindPhase: vec2f,
    @location(3) @interpolate(flat) length: f32,
}

@vertex fn vertex(
    @builtin(vertex_index) index: u32,
    @location(0) ends: vec4f,
    @location(1) corner: vec2f,
    @location(2) color: vec4f,
    @location(3) kindPhaseViewport: vec4f,
) -> Vertex {
    let uv = vec2f(f32(index & 1u), f32(index >> 1u));
    let kind = kindPhaseViewport.x;
    let edge = ends.zw - ends.xy;
    var out: Vertex;
    out.length = length(edge);
    var point = ends.xy;
    if (kind == FILL) {
        // A triangle, with its last corner twice to complete the strip.
        if (index == 1u) { point = ends.zw; }
        if (index > 1u) { point = corner; }
    } else if (kind == MARKER) {
        out.local = (uv - 0.5) * 11.0;
        point += out.local;
    } else {
        let tangent = edge / out.length;
        // An arrow's lines reach past their ends, which are round.
        let reach = select(0.0, 2.5, kind == ARROW);
        out.local = vec2f(mix(-reach, out.length + reach, uv.x), (uv.y - 0.5) * 5.0);
        point += tangent * out.local.x + vec2f(-tangent.y, tangent.x) * out.local.y;
    }
    out.position = vec4f(point / kindPhaseViewport.zw * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
    out.color = color;
    out.kindPhase = kindPhaseViewport.xy;
    return out;
}

@fragment fn fragment(in: Vertex) -> @location(0) vec4f {
    let white = vec3f(1);
    let color = in.color.rgb;
    let alpha = in.color.a;
    let kind = in.kindPhase.x;
    if (kind == FILL) { return vec4f(color, 0.15 * alpha); }
    if (kind == MARKER) {
        let radius = length(in.local);
        let ring = smoothstep(2.5, 3.5, radius);
        return vec4f(mix(white, color, ring), mix(1.0, alpha, ring) * (1.0 - smoothstep(4.5, 5.5, radius)));
    }
    if (kind == ARROW) {
        let away = distance(in.local, vec2f(clamp(in.local.x, 0.0, in.length), 0.0));
        return vec4f(color, alpha * (1.0 - smoothstep(1.0, 2.0, away)));
    }
    // Continuous five-pixel dashes with four-pixel gaps, including across corners.
    if (kind != LENS && (in.local.x + in.kindPhase.y) % 9.0 >= 5.0) { discard; }
    let away = abs(in.local.y);
    let halo = smoothstep(0.5, 1.5, away);
    if (kind == AREA) { return vec4f(color, alpha * (1.0 - halo)); }
    // The halo, at 85%, also lies under the line.
    let line = alpha * (1.0 - halo);
    return vec4f(mix(white, color, line), mix(0.85, 1.0, line) * (1.0 - smoothstep(1.5, 2.5, away)));
}
