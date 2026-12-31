struct Stop {
    color: vec4f,
    value: f32,
}

struct Style {
    band: u32,
    count: u32,
    linear: u32,
    stops: array<Stop, 32>,
}

@group(0) @binding(6) var<uniform> opacity: f32;

@group(2) @binding(0) var bands: texture_2d_array<f32>;
@group(2) @binding(1) var<uniform> style: Style;

fn colorAt(value: f32) -> vec4f {
    var i = 0u;
    while i + 1u < style.count && style.stops[i + 1u].value <= value { i++; }
    let start = style.stops[i];
    if style.linear == 0u || i + 1u == style.count { return start.color; }
    let end = style.stops[i + 1u];
    return mix(start.color, end.color, saturate((value - start.value) / (end.value - start.value)));
}

@fragment
fn main(@location(0) uv: vec2f, @location(1) ground: vec2f) -> @location(0) vec4f {
    if isOutsideLens(ground) { discard; }
    if style.count == 0u || style.band >= textureNumLayers(bands) { return vec4f(0.0); }
    let size = vec2f(textureDimensions(bands));
    let value = textureLoad(bands, vec2u(clamp(uv * size, vec2f(0.0), size - 1.0)), style.band, 0).r;
    // Shaders may assume NaN never occurs, so test for a NaN or infinite exponent instead.
    if (bitcast<u32>(value) & 0x7f800000u) == 0x7f800000u { return vec4f(0.0); }
    let color = colorAt(value);
    let alpha = color.a * opacity;
    return vec4f(color.rgb * alpha, alpha);
}
