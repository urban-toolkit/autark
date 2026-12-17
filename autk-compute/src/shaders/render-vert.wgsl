@group(0) @binding(0) var<uniform> viewProj: mat4x4f;
@group(1) @binding(0) var<uniform> drawData: vec4f;
@vertex
fn main(@location(0) pos: vec3f) -> @builtin(position) vec4f {
    return viewProj * vec4f(scaleBuildingPosition(pos, drawData.w), 1.0);
}
