import { bindOrder, orderOf } from '../data/feature-order';
import type { AutkId } from '@urban-toolkit/autk-core';
import type { GpuWorkspace, GpuMatrix } from '../../workspace';
import { featureOrder, rankedIds, weightMatrices, type GpuSpatialWeights } from '../spatial/weights';

declare const featureReference: unique symbol;
/** Opaque references to input features. Only Compute encodes absence and device addresses. */
export interface GpuFeatureReferences {
    readonly [featureReference]: true;
}

const storage = new WeakMap<GpuFeatureReferences, GpuMatrix>();

export function references(matrix: GpuMatrix, graph: GpuSpatialWeights): GpuFeatureReferences {
    const result = Object.freeze({}) as GpuFeatureReferences;
    storage.set(result, bindOrder(matrix, featureOrder.get(graph)));
    return result;
}

export function referenceMatrix(ref: GpuFeatureReferences): GpuMatrix {
    const matrix = storage.get(ref);
    if (!matrix) throw new TypeError('Expected GPU feature references produced by this workspace.');
    return matrix;
}

export async function resolveReferences(gpu: GpuWorkspace, refs: GpuFeatureReferences) {
    const matrix = referenceMatrix(refs);
    const ids = orderOf(matrix);
    if (!ids) throw new Error('A numerical graph has no feature identities.');
    const data = await gpu.read(matrix);
    const byId = new Map<AutkId, AutkId | null>();
    data.forEach((row, i) => {
        if (row > ids.length) throw new RangeError('Unknown feature reference.');
        byId.set(ids[i], ids[row] ?? null);
    });
    return byId;
}

/** Prefer the lowest session ID on equal scores, independent of submission order. */
export async function featureRanks(gpu: GpuWorkspace, graph: GpuSpatialWeights) {
    const ids = featureOrder.get(graph);
    const ranks = ids && rankedIds(ids);
    if (ranks) return { rank: await gpu.upload(ranks.rank), order: ranks.order };
}

/** A feature may have no neighbors. Leave the null representation on the device. */
export async function selectNeighbor(
    gpu: GpuWorkspace,
    scores: GpuMatrix,
    graph: GpuSpatialWeights,
    mode: 'min' | 'max',
) {
    const { offsets, indices } = weightMatrices(graph);
    if (
        scores.cols !== 1 ||
        offsets.rows !== scores.rows + 1 ||
        offsets.cols !== 1 ||
        offsets.kind !== 'u32' ||
        indices.kind !== 'u32' ||
        (mode !== 'min' && mode !== 'max')
    )
        throw new TypeError('Expected one score per feature and a min or max neighbor selection.');
    const ranks = await featureRanks(gpu, graph);
    return gpu.map({
        inputs: [scores, offsets, indices, ...(ranks ? [ranks.rank] : [])],
        rows: scores.rows,
        cols: 1,
        kind: 'u32',
        body: `var best = ${scores.rows}u;
            for (var j = x1[row]; j < min(x1[row + 1u], arrayLength(&x2)); j++) {
                let candidate = x2[j];
                if (candidate >= ${scores.rows}u) { continue; }
                if (best == ${scores.rows}u || x0[candidate] ${mode === 'min' ? '<' : '>'} x0[best] ||
                    (x0[candidate] == x0[best] && ${ranks ? 'x3[candidate] < x3[best]' : 'candidate < best'})) {
                    best = candidate;
                }
            }
            return best;`,
    });
}
