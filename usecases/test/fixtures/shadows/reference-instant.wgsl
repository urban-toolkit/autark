// Per-receiver brute-force reference path. Coordinates are relative local meters.
let direction = normalize(vec3f(sun_x, sun_y, sun_z));
let origin = vec3f(rx, ry, rz);
var nearest = 3.402823e38;
var hit = 0.0;
for (var i = 0u; i + 8u < triangles_length; i += 9u) {
    let a = vec3f(triangles[i], triangles[i + 1u], triangles[i + 2u]);
    let b = vec3f(triangles[i + 3u], triangles[i + 4u], triangles[i + 5u]);
    let c = vec3f(triangles[i + 6u], triangles[i + 7u], triangles[i + 8u]);
    let e1 = b - a;
    let e2 = c - a;
    let p = cross(direction, e2);
    let det = dot(e1, p);
    if abs(det) < 1e-8 { continue; }
    let t = origin - a;
    let u = dot(t, p) / det;
    if u < 0.0 || u > 1.0 { continue; }
    let q = cross(t, e1);
    let v = dot(direction, q) / det;
    if v < 0.0 || u + v > 1.0 { continue; }
    let distance = dot(e2, q) / det;
    if distance > 1e-7 && distance < nearest {
        nearest = distance;
        hit = f32(i / 9u + 1u);
    }
}
return hit;
