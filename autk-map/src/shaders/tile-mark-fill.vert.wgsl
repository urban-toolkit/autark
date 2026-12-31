@group(1) @binding(0) var<uniform> modelView: mat4x4f;
@group(1) @binding(1) var<uniform> projection: mat4x4f;

const FILL_OPACITY = 0.24;

struct VSOut {
    @builtin(position) outPosition: vec4<f32>,
    @location(0) outState: f32,
    @location(1) outOpacity: f32,
    @location(2) outGround: vec2f,
 };

// One quad per instance: its north corners, its south corners, and whether it is selected (1) or hovered (2).
@vertex
fn main(
    @builtin(vertex_index) corner: u32,
    @location(0) inNorth: vec4f,
    @location(1) inSouth: vec4f,
    @location(2) inState: f32,
) -> VSOut {
    let corners = select(inNorth, inSouth, corner >= 2u);
    let position = select(corners.xy, corners.zw, (corner & 1u) != 0u);
    return VSOut(projection * modelView * vec4f(position, 0.0, 1.0), inState, FILL_OPACITY, position);
}
