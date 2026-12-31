@group(1) @binding(0) var<uniform> modelView: mat4x4f;
@group(1) @binding(1) var<uniform> projection: mat4x4f;
@group(2) @binding(0) var<uniform> widthOverride: f32;
@group(2) @binding(1) var<storage, read> adjacency: array<vec4f>;

struct VSOut {
    @builtin(position) outPosition: vec4f,
    @location(0) outThematic: f32,
    @location(1) outHighlighted: f32,
    @location(2) outThematicValid: f32,
    @location(3) outSkipped: f32,
    @location(4) outGround: vec2f,
};

@vertex
fn main(
    @builtin(vertex_index) vertexIndex: u32,
    @location(0) center: vec2f,
    @location(4) defaultWidth: f32,
    @location(5) thematic: f32,
    @location(6) highlighted: f32,
    @location(7) thematicValid: f32,
    @location(8) skipped: f32,
) -> VSOut {
    let index = (vertexIndex / 5u) * nodeStride;
    let position = expandLineVertex(vertexIndex, center, adjacency[index],
        adjacency[index + nodeStride - 1u], defaultWidth, widthOverride);
    var out: VSOut;
    out.outPosition = projection * modelView * vec4f(position, 0.0, 1.0);
    out.outThematic = thematic;
    out.outHighlighted = highlighted;
    out.outThematicValid = thematicValid;
    out.outSkipped = skipped;
    out.outGround = position;
    return out;
}
