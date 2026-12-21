// Shared by CPU triangle construction and GPU point construction.
// Matches the two vec3s and two packed words in shaders/bvh.wgsl.
export const leafSize = 8;
export const itemLimit = 2 ** 28;
