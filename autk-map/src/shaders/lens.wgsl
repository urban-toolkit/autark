// Where a layer is drawn, as [minX, minY, maxX, maxY] on the ground from the map's origin: in the map's lens, or
// everywhere for a layer that is not in it. Comes before the fragment shader of every flat layer.
@group(0) @binding(9) var<uniform> lens : vec4f;

fn isOutsideLens(ground: vec2f) -> bool {
    return any(ground < lens.xy) || any(ground > lens.zw);
}

