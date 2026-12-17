fn expandPoint(center: vec2f, local: vec2f, radius: f32) -> vec2f {
    return center + local * radius;
}
