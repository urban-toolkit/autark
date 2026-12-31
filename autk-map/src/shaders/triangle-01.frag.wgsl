@group(0) @binding(0) var<uniform> color : vec4f;
@group(0) @binding(1) var<uniform> interactionColors : array<vec4f, 2>;
@group(0) @binding(2) var<uniform> showThematic : f32;
@group(0) @binding(3) var<uniform> showHighlight : f32;
@group(0) @binding(4) var cMapTex : texture_2d<f32>;
@group(0) @binding(5) var cMapSampler : sampler;
@group(0) @binding(6) var<uniform> opacity : f32;
@group(0) @binding(7) var<uniform> domainParams : vec4f;
@group(0) @binding(8) var<uniform> invalidValueColor : vec4f;

// The least opacity of a highlighted feature. Lines keep 1. Areas lower it, so the ground shows through them.
override leastHighlightOpacity : f32 = 1.0;

@fragment
fn main(@location(0) inThematic: f32, @location(1) inHighlighted: f32, @location(2) inThematicValid: f32, @location(3) inSkipped: f32, @location(4) inGround: vec2f) -> @location(0) vec4f {

    if (inSkipped > 0.0 || isOutsideLens(inGround)) {
        discard;
    }

    var color = vec4f(color.r / 255, color.g / 255, color.b / 255, color.a);

    var thematicValue = inThematic;
    if (domainParams.z > 1.5) {
        let nCategories = domainParams.w;
        let denom = max(1.0, nCategories - 1.0);
        thematicValue = clamp(inThematic / denom, 0.0, 1.0);
    } else if (domainParams.z > 0.5) {
        let minVal = domainParams.x;
        let maxVal = domainParams.y;
        let range = maxVal - minVal;
        thematicValue = select(0.0, clamp((inThematic - minVal) / range, 0.0, 1.0), range > 0.0);
    }

    var sampledColor = textureSample(cMapTex, cMapSampler, vec2f(thematicValue, 0.0));

    // A highlighted feature never fades below its least opacity: at the layer's opacity alone it could vanish.
    var drawOpacity = opacity;
    if (showHighlight >= 0.0 && (inHighlighted > 1.5 || (showHighlight > 0.0 && inHighlighted > 0.0))) {
        let interaction = interactionColors[select(0, 1, inHighlighted > 1.5)];
        color = vec4f(interaction.rgb / 255.0, interaction.a);
        drawOpacity = max(opacity, leastHighlightOpacity);
    }
    else if (showThematic > 0 && inThematicValid < 0.5) {
        color = vec4f(invalidValueColor.r / 255, invalidValueColor.g / 255, invalidValueColor.b / 255, invalidValueColor.a);
    }
    else if (showThematic > 0) {
        color = sampledColor;
    }
    return vec4f(color.rgb * drawOpacity, drawOpacity);
}
