import {
    FeatureIndex,
    resolveRenderLayerType,
    TriangulatorBuildings,
    TriangulatorPolygons,
    type AutkId,
} from '@urban-toolkit/autk-core';
import type { RenderLayer } from '../api';

export interface RayMesh {
    /** Local XYZ triples. Feature and part indices have one entry per triangle. */
    positions: Float32Array;
    indices?: Uint32Array;
    featureIndices?: Uint32Array;
    partIndices?: Uint32Array;
}
export type RaySceneInput = { coordinateOrigin?: [number, number] } & (
    { layers: RenderLayer[]; mesh?: never } | { mesh: RayMesh; layers?: never }
);
export interface RayFeature {
    layerId: string;
    autkId: AutkId;
    featureIndex: number;
}

function layerMeshes(layers: RenderLayer[], origin: number[], features: RayFeature[]): RayMesh[] {
    const ids = new Set<string>();
    return layers.map((layer) => {
        if (!layer.id || ids.has(layer.id)) throw new Error('Expected unique ray layer IDs.');
        ids.add(layer.id);
        const index = new FeatureIndex(layer.collection);
        const base = features.length;
        layer.collection.features.forEach((_, i) =>
            features.push({ layerId: layer.id, autkId: index.idAt(i)!, featureIndex: i }),
        );
        const type = resolveRenderLayerType(layer.collection, layer.id, 'compute', layer.type);
        const parts: [number, number, number][] = [];
        if (type !== 'buildings' && !['polygons', 'surface', 'water', 'parks'].includes(type))
            throw new Error(
                'Ray layers require building or polygon geometry. Supply an explicit triangle mesh for other surfaces.',
            );
        const packed =
            type === 'buildings'
                ? TriangulatorBuildings.buildPackedMesh(
                      layer.collection,
                      origin,
                      false,
                      layer.id,
                      (_, part, _polygon, first, n) => parts.push([part, first, n]),
                  )
                : undefined;
        const [[geometry], components] = packed
            ? ([[packed.geometry], packed.components] as const)
            : TriangulatorPolygons.buildMesh(layer.collection, origin, layer.id, true);
        if (!geometry?.indices?.length) throw new Error('Empty ray layer: ' + layer.id);
        const indices = geometry.indices;
        const positions = packed ? geometry.position : new Float32Array((geometry.position.length / 2) * 3);
        if (packed) {
            const scale = layer.buildingHeightScale ?? 1;
            if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid building scale.');
            for (let i = 2; i < positions.length; i += 3) positions[i] *= scale;
        } else {
            for (let i = 0; i < geometry.position.length / 2; i++) {
                positions[i * 3] = geometry.position[i * 2];
                positions[i * 3 + 1] = geometry.position[i * 2 + 1];
            }
        }
        const featureIndices = new Uint32Array(indices.length / 3);
        const partIndices = new Uint32Array(featureIndices.length);
        let cursor = 0;
        for (const c of components) {
            featureIndices.fill(base + c.featureIndex!, cursor, cursor + c.nTriangles);
            cursor += c.nTriangles;
        }
        for (const [part, first, n] of parts) partIndices.fill(part, first, first + n);
        return { positions, indices, featureIndices, partIndices };
    });
}

/** Depth-first layout. Internal nodes store the index after their subtree so
 * a missed box skips every descendant without a per-ray stack on the GPU. */
export function buildBvh(input: RaySceneInput) {
    const origin: [number, number] = [...(input.coordinateOrigin ?? [0, 0])];
    if (origin.length !== 2 || !origin.every(Number.isFinite)) throw new Error('Invalid ray scene origin.');
    const features: RayFeature[] = [];
    const meshes = input.mesh ? [input.mesh] : layerMeshes(input.layers, origin, features);
    const count = meshes.reduce((n, m) => n + (m.indices ? m.indices.length / 3 : m.positions.length / 9), 0);
    if (!Number.isInteger(count) || count < 1 || count >= 2 ** 28)
        throw new Error('Expected a nonempty triangle mesh within BVH limits.');
    // Three aligned XYZ vectors per triangle. Padding holds exact integer identities.
    const triangles = new Float32Array(count * 12);
    const words = new Uint32Array(triangles.buffer);
    let cursor = 0;
    for (const { positions, indices, featureIndices, partIndices } of meshes) {
        const n = indices ? indices.length / 3 : positions.length / 9;
        if (
            positions.length % 3 ||
            !Number.isInteger(n) ||
            !positions.every(Number.isFinite) ||
            indices?.some((i) => i >= positions.length / 3) ||
            (featureIndices && featureIndices.length !== n) ||
            (partIndices && partIndices.length !== n)
        )
            throw new Error('Invalid indexed ray geometry or triangle identities.');
        for (let j = 0; j < n; j++, cursor++) {
            const dst = cursor * 12;
            for (let v = 0; v < 3; v++) {
                const src = (indices?.[j * 3 + v] ?? j * 3 + v) * 3;
                for (let a = 0; a < 3; a++) triangles[dst + 4 * v + a] = positions[src + a];
            }
            words[dst + 3] = featureIndices?.[j] ?? j;
            words[dst + 7] = cursor;
            words[dst + 11] = partIndices?.[j] ?? 0;
        }
    }
    // Partition in-place at the midpoint of the widest axis. Fall back to
    // balanced halves for coincident centroids and highly skewed splits.
    const bounds = new Float32Array((count + 1) * 8);
    const links = new Uint32Array(bounds.buffer);
    let used = 0;
    function node(first: number, end: number) {
        const k = used++ * 8;
        bounds.fill(Infinity, k, k + 3);
        bounds.fill(-Infinity, k + 4, k + 7);
        for (let i = first * 12; i < end * 12; i += 4)
            for (let a = 0; a < 3; a++) {
                bounds[k + a] = Math.min(bounds[k + a], triangles[i + a]);
                bounds[k + 4 + a] = Math.max(bounds[k + 4 + a], triangles[i + a]);
            }
        if (end - first <= 8) {
            links[k + 7] = (end - first) * 2 ** 28 + first;
        } else {
            let axis = 0;
            for (let a = 1; a < 3; a++)
                if (bounds[k + 4 + a] - bounds[k + a] > bounds[k + 4 + axis] - bounds[k + axis]) axis = a;
            const split = 1.5 * (bounds[k + axis] + bounds[k + 4 + axis]);
            let mid = first;
            for (let i = first; i < end; i++) {
                const v = i * 12 + axis;
                if (triangles[v] + triangles[v + 4] + triangles[v + 8] >= split) continue;
                if (i !== mid)
                    for (let a = 0; a < 12; a++) {
                        const temp = words[mid * 12 + a];
                        words[mid * 12 + a] = words[i * 12 + a];
                        words[i * 12 + a] = temp;
                    }
                mid++;
            }
            if (Math.min(mid - first, end - mid) < (end - first) / 4) mid = Math.floor((first + end) / 2);
            node(first, mid);
            node(mid, end);
        }
        links[k + 3] = used;
    }
    node(0, count);
    return { triangles, words, nodes: links.slice(0, used * 8), origin, features };
}
