// Scale model elevations before adding terrain or applying camera transforms.
fn scaleBuildingPosition(position: vec3f, scale: f32) -> vec3f {
    return vec3f(position.xy, position.z * scale);
}
