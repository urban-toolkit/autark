override occluder: bool = false;

@fragment
fn main(@location(0) color: vec3<f32>) -> @location(0) vec4<f32> {
    // Zero is the reserved no-hit ID. Hidden geometry must write neither color nor depth.
    if (all(color == vec3<f32>(0.0))) {
        discard;
    }

    // A visible roof in another layer must also clear any earlier ID at the same depth.
    return select(vec4<f32>(color, 1.0), vec4<f32>(0.0), occluder);
}
