@group(0) @binding(1) var<uniform> interactionColors : array<vec4f, 2>;

@fragment
fn main(@location(0) inState: f32, @location(1) inOpacity: f32) -> @location(0) vec4f {
    let color = interactionColors[select(0, 1, inState > 1.5)].rgb / 255.0;
    return vec4f(color * inOpacity, inOpacity);
}
