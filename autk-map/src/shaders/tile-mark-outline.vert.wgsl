@group(1) @binding(0) var<uniform> modelView: mat4x4f;
@group(1) @binding(1) var<uniform> projection: mat4x4f;

// Width and height of the canvas and width of the outline, in CSS pixels.
@group(2) @binding(0) var<uniform> stroke: vec4f;

const OUTLINE_OPACITY = 0.95;

struct VSOut {
    @builtin(position) outPosition: vec4<f32>,
    @location(0) outState: f32,
    @location(1) outOpacity: f32,
    @location(2) outGround: vec2f,
 };

// Moves an end that lies behind the camera along its segment to just in front of it, where dividing by w works.
fn inFront(end: vec4f, other: vec4f) -> vec4f {
    let least = 0.001 * max(end.w, other.w);
    if (end.w >= least) {
        return end;
    }
    return mix(end, other, (least - end.w) / (other.w - end.w));
}

// One segment per instance: its two ends, then its state (1 selected, 2 hovered) and whether each end is a corner.
@vertex
fn main(
    @builtin(vertex_index) corner: u32,
    @location(0) inEnds: vec4f,
    @location(1) inLook: vec3f,
) -> VSOut {
    let transform = projection * modelView;
    let first = transform * vec4f(inEnds.xy, 0.0, 1.0);
    let last = transform * vec4f(inEnds.zw, 0.0, 1.0);
    if (max(first.w, last.w) <= 0.0) {
        return VSOut(vec4f(2.0, 2.0, 0.0, 1.0), 0.0, 0.0, vec2f(0.0));
    }

    let a = inFront(first, last);
    let b = inFront(last, first);
    let delta = (b.xy / b.w - a.xy / a.w) * stroke.xy;
    let lengthInPixels = length(delta);
    if (lengthInPixels <= 0.00001) {
        return VSOut(vec4f(2.0, 2.0, 0.0, 1.0), 0.0, 0.0, vec2f(0.0));
    }

    let tangent = delta / lengthInPixels;
    let normal = vec2f(-tangent.y, tangent.x);
    let atLast = corner >= 2u;
    let side = (corner & 1u) != 0u;
    // A corner reaches half a width further, so the sides that meet there leave no gap.
    let reach = select(-inLook.y, inLook.z, atLast);
    let offset = (tangent * reach + select(-normal, normal, side)) * stroke.z / stroke.xy;
    let center = select(a, b, atLast);
    return VSOut(vec4f(center.xy + offset * center.w, center.zw), inLook.x, OUTLINE_OPACITY, select(inEnds.xy, inEnds.zw, atLast));
}
