import { featureRows } from '../../../feature-snapshot';
import type { FeatureCollection, Geometry } from 'geojson';
import { ensureAutkIds, type AutkId, type IdentifiedCollection } from '@urban-toolkit/autk-core';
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

export type GpuSpatialWeights = GpuFeatureWeights | GpuMatrixWeights;

declare const featureWeights: unique symbol;
/** Pass the relation directly to graph and spatial operations. */
export interface GpuFeatureWeights {
    readonly [featureWeights]: true;
    readonly values: GpuMatrix;
}

/** Compressed adjacency for raw numerical matrices. */
export interface GpuMatrixWeights {
    /** One start offset per row followed by the total edge count. */
    offsets: GpuMatrix;
    /** Neighbor row indices in adjacency order. */
    indices: GpuMatrix;
    /** One positive weight per edge. */
    values: GpuMatrix;
}

const storage = new WeakMap<GpuFeatureWeights, GpuMatrixWeights>();

export function weightMatrices(weights: GpuSpatialWeights): GpuMatrixWeights {
    if ('indices' in weights) return weights;
    const packed = storage.get(weights);
    if (!packed) throw new Error('Expected matching workspace spatial weights.');
    return packed;
}

export function weightHandles(weights?: GpuSpatialWeights) {
    if (!weights) return [];
    const { offsets, indices, values } = weightMatrices(weights);
    return [offsets, indices, values];
}

// Resolve identity before uploading adjacency. Collection order can change between requests.
export function packWeights(
    collection: Collection,
    neighbors: ReadonlyMap<AutkId, readonly SpatialNeighbor[]>,
    normalize: boolean,
) {
    return adjacency(ensureAutkIds(collection), neighbors, normalize);
}

function adjacency(
    collection: IdentifiedCollection<Collection>,
    neighbors: ReadonlyMap<AutkId, readonly SpatialNeighbor[]>,
    normalize: boolean,
) {
    const { features } = collection;
    const index = featureRows(features);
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

function coordinates(collection: Collection, order?: Uint32Array) {
    const data = new Float32Array(collection.features.length * 2);
    let x0 = 0,
        y0 = 0;
    for (let i = 0; i < collection.features.length; i++) {
        const { geometry } = collection.features[order?.[i] ?? i];
        if (geometry?.type !== 'Point') throw new Error('Expected Point features for k-nearest spatial weights.');
        const [x, y] = geometry.coordinates;
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Expected finite XY coordinates.');
        if (!i) {
            x0 = x;
            y0 = y;
        }
        data[2 * i] = x - x0;
        data[2 * i + 1] = y - y0;
    }
    if (!data.every(Number.isFinite)) throw new Error('Spatial extent exceeds f32 range.');
    return data;
}

// Only a graph produced from identified data has an ID-based tie order.
// The graph is created anew for each operation and owns its private snapshot.
export const featureOrder = new WeakMap<GpuSpatialWeights, readonly AutkId[]>();

export function rankedIds(ids: readonly AutkId[]) {
    if (!ids.some((id, i) => i && id < ids[i - 1])) return;
    const order = Uint32Array.from(ids, (_, i) => i).sort((a, b) => ids[a] - ids[b]);
    const rank = new Uint32Array(order.length);
    order.forEach((row, i) => (rank[row] = i));
    return { order, rank };
}

export function prepareWeights(collection: IdentifiedCollection<Collection>, input: SpatialWeightsOptions) {
    const { normalization = 'row' } = input;
    if (normalization !== 'row' && normalization !== 'none') throw new Error('Expected row or none normalization.');
    const ids = collection.features.map((f) => f.autkId);
    if (input.neighbors !== undefined) {
        if (input.k !== undefined) throw new Error('Choose neighbors or k.');
        return { ids, graph: adjacency(collection, input.neighbors, normalization === 'row') };
    }
    // KNN breaks exact ties by input position. Sort privately and restore the submitted order on the GPU.
    const ranks = rankedIds(ids);
    return { ids, ranks, points: coordinates(collection, ranks?.order), k: input.k, normalization };
}

export async function uploadWeights(gpu: GpuWorkspace, prepared: ReturnType<typeof prepareWeights>) {
    const { ids, graph } = prepared;
    const result = graph
        ? {
              offsets: await gpu.upload(graph.offsets),
              indices: await gpu.upload(graph.indices),
              values: await gpu.upload(graph.values),
          }
        : await nearestWeights(
              gpu,
              await gpu.upload(prepared.points, 2),
              prepared.k,
              prepared.normalization,
              prepared.ranks,
          );
    const weights = Object.freeze({ values: result.values }) as GpuFeatureWeights;
    storage.set(weights, result);
    featureOrder.set(weights, ids);
    return weights;
}

export function spatialWeights(gpu: GpuWorkspace, input: SpatialWeightsInput): Promise<GpuSpatialWeights> {
    if ('points' in input) return nearestWeights(gpu, input.points, input.k, input.normalization);
    return uploadWeights(gpu, prepareWeights(ensureAutkIds(input.collection), input));
}

async function nearestWeights(
    gpu: GpuWorkspace,
    points: GpuMatrix,
    k: number,
    normalization = 'row',
    ranks?: ReturnType<typeof rankedIds>,
) {
    if (normalization !== 'row' && normalization !== 'none') throw new Error('Expected row or none normalization.');
    if (!Number.isSafeInteger(k) || k < 1 || k >= points.rows) throw new Error('Expected 1 <= k < number of sites.');
    const nearest = await gpu.nearestNeighbors(points, { k });
    const indices = ranks
        ? await gpu.map({
              inputs: [nearest, await gpu.upload(ranks.rank), await gpu.upload(ranks.order)],
              rows: points.rows,
              cols: k,
              kind: 'u32',
              body: `return x2[x0[x1[row]*${k}u+col]];`,
          })
        : nearest;
    const offsets = await gpu.map({ inputs: [], rows: points.rows + 1, cols: 1, kind: 'u32', body: `return i*${k}u;` });
    const values = await gpu.map({
        inputs: [],
        rows: points.rows * k,
        cols: 1,
        body: `return 1.0/${normalization === 'row' ? k : 1}.0;`,
    });
    return { offsets, indices, values };
}
