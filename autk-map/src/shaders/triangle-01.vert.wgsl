@group(1) @binding(0) var<uniform> modelView: mat4x4f;
@group(1) @binding(1) var<uniform> projection: mat4x4f;

struct VSOut {
    @builtin(position) outPosition: vec4<f32>,
    @location(0) outThematic: f32,
    @location(1) outHighlighted: f32,
    @location(2) outThematicValid: f32,
    @location(3) outSkipped: f32,
    @location(4) outGround: vec2<f32>,
 };

@vertex
fn main(@location(0) inPosition: vec2f, @location(1) inThematic: f32, @location(2) inHighlighted: f32, @location(3) inThematicValid: f32, @location(4) inSkipped: f32) -> VSOut {
    var vsOut: VSOut;

    vsOut.outPosition = projection * modelView * vec4f(inPosition.x, inPosition.y, 0.0, 1);
    vsOut.outThematic = inThematic;
    vsOut.outHighlighted = inHighlighted;
    vsOut.outThematicValid = inThematicValid;
    vsOut.outSkipped = inSkipped;
    vsOut.outGround = inPosition;

    return vsOut;
}
