@group(2) @binding(9) var<storage, read> lens : array<vec4f>;
#include lens-test.wgsl;
#include pick-color.wgsl;

@fragment
fn main(@location(0) color: vec3f, @location(1) ground: vec2f) -> @location(0) vec4f {
    if (isOutsideLens(ground)) { discard; }
    return pickColor(color);
}
