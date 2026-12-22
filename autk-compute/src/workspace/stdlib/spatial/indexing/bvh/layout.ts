// Shared by CPU triangle construction and GPU point construction.
// Matches the two vec3s and two packed words in shaders/bvh.wgsl.
export const leafSize = 8;
export const itemLimit = 2 ** 28;

// Limit box storage for wide feature vectors. A distance in this projection
// is a lower bound only. Every candidate is scored in the original space.
export function boundAxes(cols: number) {
    return Math.min(cols, 16);
}
export function nodeWords(cols: number) {
    return cols === 2 || cols === 3 ? 8 : 2 * boundAxes(cols) + 2;
}
