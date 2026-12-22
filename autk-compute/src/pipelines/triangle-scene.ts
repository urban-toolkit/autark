import { packTriangles, type TriangleMesh } from '../workspace/stdlib/geometry/triangles';
import { itemLimit } from '../workspace/stdlib/spatial/indexing/bvh/layout';
import {
    FeatureIndex,
    resolveRenderLayerType,
    TriangulatorBuildings,
    TriangulatorPolygons,
    type AutkId,
} from '@urban-toolkit/autk-core';
import type { RenderLayer } from './types';

export type RaySceneInput = { coordinateOrigin?: [number, number] } & (
    { layers: RenderLayer[]; mesh?: never } | { mesh: TriangleMesh; layers?: never }
);
export interface RayFeature {
    layerId: string;
    autkId: AutkId;
    featureIndex: number;
}

function layerMeshes(layers: RenderLayer[], origin: number[], features: RayFeature[]): TriangleMesh[] {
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
                      layer.crs,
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

// Both pixel rendering and raycasting need local coordinates and a feature lookup.
export function packTriangleScene(input: RaySceneInput, index: 'triangle' | 'layer') {
    const origin: [number, number] = [...(input.coordinateOrigin ?? [0, 0])];
    if (origin.length !== 2 || !origin.every(Number.isFinite)) throw new Error('Invalid ray scene origin.');
    const features: RayFeature[] = [];
    const meshes = input.mesh ? [input.mesh] : layerMeshes(input.layers, origin, features);
    // Keep the same scene size limit for both pipelines before allocating packed storage.
    return { ...packTriangles(meshes, index, itemLimit), origin, features };
}
