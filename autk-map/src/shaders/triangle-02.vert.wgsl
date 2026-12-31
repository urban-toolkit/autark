@group(1) @binding(0) var<uniform> modelView: mat4x4f;
@group(1) @binding(1) var<uniform> projection: mat4x4f;

struct VSOut {
    @builtin(position) outPosition: vec4<f32>,
    @location(0) outSkipped: f32,
    @location(1) outInteraction: f32,
    @location(2) outGround: vec2f,
 };

@vertex
fn main(@location(0) inPosition: vec2f, @location(3) inSkipped: f32) -> VSOut {
    var vsOut: VSOut;

    vsOut.outPosition = projection * modelView * vec4f(inPosition.x, inPosition.y, 0.0, 1);
    vsOut.outSkipped = inSkipped;
    vsOut.outInteraction = 0.0;
    vsOut.outGround = inPosition;

    return vsOut;
}

@group(2) @binding(0) var<uniform> stroke : vec4f;
@group(2) @binding(1) var<storage, read> positions : array<vec2f>;
@group(2) @binding(2) var<storage, read> indices : array<u32>;
@group(2) @binding(3) var<storage, read> skipped : array<f32>;
@group(2) @binding(4) var<storage, read> interaction : array<f32>;

@vertex
fn thickBorder(@builtin(vertex_index) corner: u32, @builtin(instance_index) edge: u32) -> VSOut {
    let first = indices[2u * edge];
    let last = indices[2u * edge + 1u];
    let state = interaction[first];
    if (state <= 0.0 || skipped[first] > 0.0) {
        return VSOut(vec4f(2.0, 2.0, 0.0, 1.0), 1.0, 0.0, vec2f(0.0));
    }

    let transform = projection * modelView;
    let a = transform * vec4f(positions[first], 0.0, 1.0);
    let b = transform * vec4f(positions[last], 0.0, 1.0);
    // Keep the regular border pass for edges that cross the camera plane.
    if (min(a.w, b.w) <= 0.00001) {
        return VSOut(vec4f(2.0, 2.0, 0.0, 1.0), 1.0, 0.0, vec2f(0.0));
    }
    let delta = (b.xy / b.w - a.xy / a.w) * stroke.xy;
    let lengthInPixels = length(delta);
    if (lengthInPixels <= 0.00001) {
        return VSOut(vec4f(2.0, 2.0, 0.0, 1.0), 1.0, 0.0, vec2f(0.0));
    }
    let tangent = delta / lengthInPixels;
    let normal = vec2f(-tangent.y, tangent.x);
    let end = corner >= 2u;
    let side = (corner & 1u) != 0u;
    // Square caps overlap adjoining segments so corners have no gaps.
    let offset = (select(-tangent, tangent, end) + select(-normal, normal, side)) * stroke.z / stroke.xy;
    let point = select(a, b, end);
    return VSOut(vec4f(point.xy + offset * point.w, point.zw), 0.0, state, select(positions[first], positions[last], end));
}
