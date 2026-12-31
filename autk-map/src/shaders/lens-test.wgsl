fn isOutsideLens(ground: vec2f) -> bool {
    let bounds = lens[0];
    if (any(ground < bounds.xy) || any(ground > bounds.zw)) { return true; }
    let shape = lens[1];
    if (shape.w == 0.0) { return false; }
    if (shape.w == 1.0) {
        let delta = ground - shape.xy;
        return dot(delta, delta) > shape.z * shape.z;
    }
    var inside = false;
    for (var i = 2u; i < arrayLength(&lens); i++) {
        let edge = lens[i];
        let a = edge.xy;
        let b = edge.zw;
        let side = (b.x-a.x)*(ground.y-a.y) - (b.y-a.y)*(ground.x-a.x);
        if (side == 0.0 && all(ground >= min(a,b)) && all(ground <= max(a,b))) { return false; }
        if ((a.y > ground.y) != (b.y > ground.y) && ((side > 0.0) == (b.y > a.y))) {
            inside = !inside;
        }
    }
    return !inside;
}
