// Packed in lens-geometry.ts. Rectangles and circles need no edge reads.
@group(0) @binding(9) var<storage, read> lens : array<vec4f>;

#include lens-test.wgsl;
