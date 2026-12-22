// Compute supplies one invocation per ray, iterating over its distinct sources.
// x0 holds ground samples, x1 the solar directions, x2 the planar grid settings.
let width = u32(x2[0]);
let height = u32(x2[1]);
let start = u32(x2[6]);
let end = u32(x2[7]);
let words = u32(x2[8]);
let exact = x2[9] > 0.0;
let sampleIndex = select(select(start, end - 1u, directionIndex > 0u), start + directionIndex, exact);
let j = sampleIndex * 3u;
let sun = vec3f(x1[j], x1[j+1u], x1[j+2u]);
if (sun.z <= 1e-5) { continue; }
if (rank == 0u && truncated) { atomicAdd(&out2[0], 1u); }

let point = vec3f(x0[originIndex*3u], x0[originIndex*3u+1u], 0.0) + sun * hitDistance;
let first = select(start, sampleIndex, exact);
let last = select(end, sampleIndex + 1u, exact);
for (var s=first; s<last; s++) {
    var cell = originIndex;
    if (!exact) {
        let k = s * 3u;
        let direction = vec3f(x1[k], x1[k+1u], x1[k+2u]);
        if (direction.z <= 1e-5) { continue; }
        let ground = point.xy - point.z * (direction.xy / direction.z);
        let xy = floor((ground - vec2f(x2[2], x2[3])) / vec2f(x2[4], x2[5]));
        if (any(xy < vec2f(0.0)) || any(xy >= vec2f(f32(width), f32(height)))) { continue; }
        cell = u32(xy.y)*width + u32(xy.x);
    }
    let bit = 1u << (s % 32u);
    let previous = atomicOr(&out0[cell*words+s/32u], bit);
    if ((previous & bit) == 0u) { atomicAdd(&out1[featureIndex], 1u); }
}
