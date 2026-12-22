export interface TriangleMesh {
    /** Local XYZ triples. Feature and part indices have one entry per triangle. */
    positions: Float32Array;
    indices?: Uint32Array;
    featureIndices?: Uint32Array;
    partIndices?: Uint32Array;
}

/** The same storage holds f32 positions and exact u32 identifiers. */
export interface PackedTriangles {
    triangles: Float32Array;
    words: Uint32Array;
    count: number;
}

/** Store the original triangle or mesh index alongside the feature and part IDs. */
export function packTriangles(
    meshes: readonly TriangleMesh[],
    index: 'triangle' | 'layer' = 'triangle',
    exclusiveLimit = Infinity,
): PackedTriangles {
    const count = meshes.reduce((n, m) => n + (m.indices ? m.indices.length / 3 : m.positions.length / 9), 0);
    if (!Number.isInteger(count) || count < 1 || count >= exclusiveLimit)
        throw new Error('Expected a nonempty triangle mesh within the supported size range.');
    // Three aligned XYZ vectors per triangle. Padding holds exact integer identities.
    const triangles = new Float32Array(count * 12);
    const words = new Uint32Array(triangles.buffer);
    let cursor = 0;
    for (const [layer, { positions, indices, featureIndices, partIndices }] of meshes.entries()) {
        const n = indices ? indices.length / 3 : positions.length / 9;
        if (
            positions.length % 3 ||
            !Number.isInteger(n) ||
            !positions.every(Number.isFinite) ||
            indices?.some((i) => i >= positions.length / 3) ||
            (featureIndices && featureIndices.length !== n) ||
            (partIndices && partIndices.length !== n)
        )
            throw new Error('Invalid indexed triangle geometry or triangle identities.');
        for (let j = 0; j < n; j++, cursor++) {
            const dst = cursor * 12;
            for (let v = 0; v < 3; v++) {
                const src = (indices?.[j * 3 + v] ?? j * 3 + v) * 3;
                for (let a = 0; a < 3; a++) triangles[dst + 4 * v + a] = positions[src + a];
            }
            words[dst + 3] = featureIndices?.[j] ?? j;
            // Rays need the pre-BVH triangle order. Pixels use this slot for the layer table.
            words[dst + 7] = index === 'layer' ? layer : cursor;
            words[dst + 11] = partIndices?.[j] ?? 0;
        }
    }
    return { triangles, words, count };
}
