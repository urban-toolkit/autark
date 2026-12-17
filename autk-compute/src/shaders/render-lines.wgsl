// XY center, default full width and optional uniform full width per node.
@group(0) @binding(0) var<storage, read> centers: array<vec4f>;
@group(0) @binding(1) var<storage, read> adjacency: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> positions: array<f32>;

@compute @workgroup_size(64)
fn expandLines(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&centers)) { return; }
    let center = centers[id.x];
    let index = id.x * nodeStride;
    for (var role = 0u; role < 5u; role++) {
        let vertex = id.x * 5u + role;
        let xy = expandLineVertex(vertex, center.xy, adjacency[index],
            adjacency[index + nodeStride - 1u], center.z, center.w);
        positions[3u * vertex] = xy.x;
        positions[3u * vertex + 1u] = xy.y;
        positions[3u * vertex + 2u] = 0.0;
    }
}
