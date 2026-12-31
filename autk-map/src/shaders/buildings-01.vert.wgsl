@group(1) @binding(0) var<uniform> modelView: mat4x4f;
@group(1) @binding(1) var<uniform> projection: mat4x4f;

@group(2) @binding(0) var<uniform> terrainHeights: TerrainHeights;
@group(2) @binding(1) var terrainHeightTexture: texture_2d_array<f32>;

#include height-lookup.wgsl;

struct VSOut {
    @builtin(position) outPosition: vec4<f32>,
    @location(0) outNormal: vec3<f32>,
    @location(1) outThematic: f32,
    @location(2) outHighlighted: f32,
    @location(3) outThematicValid: f32,
    @location(4) outSkipped: f32,
    @location(5) ground: vec2f,
 };

@vertex
fn main(@location(0) inPosition: vec3f, @location(1) inNormal: vec3f, @location(2) inThematic: f32, @location(3) inHighlighted: f32, @location(4) inThematicValid: f32, @location(5) inSkipped: f32) -> VSOut {
    var vsOut: VSOut;

    let scaled = scaleBuildingPosition(inPosition, terrainHeights.header.z);
    let terrainZ = terrainHeight(inPosition.xy);
    vsOut.outPosition = projection * modelView * vec4f(scaled.xy, scaled.z + terrainZ, 1);
    // Inverse transpose up to a positive factor. The fragment shader normalizes.
    vsOut.outNormal = vec3f(inNormal.xy * terrainHeights.header.z, inNormal.z);
    vsOut.outThematic = inThematic;
    vsOut.outHighlighted = inHighlighted;
    vsOut.outThematicValid = inThematicValid;
    vsOut.outSkipped = inSkipped;
    vsOut.ground = inPosition.xy;

    return vsOut;
}
