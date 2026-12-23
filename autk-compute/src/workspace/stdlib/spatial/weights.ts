import type { FeatureCollection, Geometry } from 'geojson';
import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import type { GpuWorkspace, GpuMatrix } from '../../workspace';

/** @inline */
type Collection = FeatureCollection<Geometry | null>;
export type SpatialNeighbor = AutkId | { id: AutkId; weight: number };
export type SpatialWeightsOptions = {
    /** Divide each nonempty row by its total by default. */
    normalization?: 'row' | 'none';
} & ({ k: number; neighbors?: never } | { neighbors: ReadonlyMap<AutkId, readonly SpatialNeighbor[]>; k?: never });
export type SpatialWeightsInput =
    | (SpatialWeightsOptions & { collection: Collection })
    | { points: GpuMatrix; k: number; normalization?: 'row' | 'none' };

export interface GpuSpatialWeights {
    /** One start offset per row followed by the total edge count. */
    offsets: GpuMatrix;
    /** Neighbor row indices in adjacency order. */
    indices: GpuMatrix;
    /** One positive weight per edge. */
    values: GpuMatrix;
}

export function weightHandles(weights?: GpuSpatialWeights) {
    return weights ? [weights.offsets, weights.indices, weights.values] : [];
}

// Resolve identity before uploading adjacency. Collection order can change between requests.
export function packWeights(
    collection: Collection,
    neighbors: ReadonlyMap<AutkId, readonly SpatialNeighbor[]>,
    normalize: boolean,
) {
    const { features } = ensureAutkIds(collection);
    const index = new Map(features.map((f, i) => [f.autkId, i]));
    const n = collection.features.length;
    if (neighbors.size !== n) throw new Error('Expected a neighbor list for each autkId.');
    const offsets = new Uint32Array(n + 1);
    const indices: number[] = [];
    const values: number[] = [];
    for (let i = 0; i < n; i++) {
        const id = features[i].autkId;
        const links = neighbors.get(id);
        if (!Array.isArray(links)) throw new Error('Missing neighbors for autkId ' + id);
        const seen = new Set<number>();
        let sum = 0;
        for (const link of links) {
            const destination = typeof link === 'number' ? link : link?.id;
            const weight = typeof link === 'number' ? 1 : link?.weight;
            const j = index.get(destination);
            if (j === undefined || j === i || seen.has(j))
                throw new Error('Expected distinct, known neighbors excluding self for autkId ' + id);
            if (!Number.isFinite(weight) || weight <= 0) throw new Error('Expected positive finite spatial weights.');
            seen.add(j);
            indices.push(j);
            values.push(weight);
            sum += weight;
        }
        if (normalize) for (let j = offsets[i]; j < values.length; j++) values[j] /= sum;
        offsets[i + 1] = values.length;
    }
    if (!values.length || values.some((v) => !Number.isFinite(Math.fround(v)) || Math.fround(v) <= 0))
        throw new Error('Expected at least one edge and representable positive weights.');
    return { offsets, indices: Uint32Array.from(indices), values: Float32Array.from(values) };
}

function coordinates(collection: Collection) {
    const data = new Float32Array(collection.features.length * 2);
    let x0 = 0,
        y0 = 0;
    collection.features.forEach(({ geometry }, i) => {
        if (geometry?.type !== 'Point') throw new Error('Expected Point features for k-nearest spatial weights.');
        const [x, y] = geometry.coordinates;
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Expected finite XY coordinates.');
        if (!i) {
            x0 = x;
            y0 = y;
        }
        data[2 * i] = x - x0;
        data[2 * i + 1] = y - y0;
    });
    if (!data.every(Number.isFinite)) throw new Error('Spatial extent exceeds f32 range.');
    return data;
}

export async function spatialWeights(gpu: GpuWorkspace, input: SpatialWeightsInput): Promise<GpuSpatialWeights> {
    const { normalization = 'row' } = input;
    if (normalization !== 'row' && normalization !== 'none') throw new Error('Expected row or none normalization.');
    if ('neighbors' in input && input.neighbors !== undefined) {
        if (input.k !== undefined) throw new Error('Choose neighbors or k.');
        const graph = packWeights(input.collection, input.neighbors, normalization === 'row');
        return {
            offsets: await gpu.upload(graph.offsets),
            indices: await gpu.upload(graph.indices),
            values: await gpu.upload(graph.values),
        };
    }
    const points = 'points' in input ? input.points : await gpu.upload(coordinates(input.collection), 2);
    const k = input.k;
    if (!Number.isSafeInteger(k) || k < 1 || k >= points.rows) throw new Error('Expected 1 <= k < number of sites.');
    const indices = await gpu.nearestNeighbors(points, { k });
    const offsets = await gpu.map({ inputs: [], rows: points.rows + 1, cols: 1, kind: 'u32', body: `return i*${k}u;` });
    const values = await gpu.map({
        inputs: [],
        rows: points.rows * k,
        cols: 1,
        body: `return 1.0/${normalization === 'row' ? k : 1}.0;`,
    });
    return { offsets, indices, values };
}
