@group(0) @binding(0) var<uniform> color : vec4f;
@group(0) @binding(1) var<uniform> interactionColors : array<vec4f, 2>;
@group(0) @binding(3) var<uniform> showHighlight : f32;
@group(0) @binding(6) var<uniform> opacity : f32;

@fragment
fn main(@location(0) inSkipped: f32, @location(1) inInteraction: f32, @location(2) inGround: vec2f) -> @location(0) vec4f {
    if (inSkipped > 0.0 || isOutsideLens(inGround)) {
        discard;
    }

    if (showHighlight < 0.0 && inInteraction > 0.0) {
        let interaction = interactionColors[select(0, 1, inInteraction > 1.5)];
        return vec4f(interaction.rgb / 255.0, 1.0);
    }

    let outColor = vec4f(color.r / 255.0, color.g / 255.0, color.b / 255.0, color.a);
    return vec4f(outColor.rgb * opacity, opacity);
}
