import type { AutkId } from '@urban-toolkit/autk-core';
import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export type FeatureOrder = readonly AutkId[];

// A handle keeps its submission order across workspace scopes. A matching length
// alone never establishes a relationship between numerical rows and features.
const orders = new WeakMap<GpuMatrix, FeatureOrder>();

// Ragged samples and vertices have their own cardinality. Their owning
// offsets/topology handle identifies the exact layout, including empty runs.
const layouts = new WeakMap<GpuMatrix, GpuMatrix>();
const indices = new WeakSet<GpuMatrix>();

export function isFeatureStorage(matrix: GpuMatrix) {
    return orders.has(matrix) || layouts.has(matrix) || indices.has(matrix);
}

export function layoutOf(matrix: GpuMatrix) {
    return layouts.get(matrix);
}

export function bindLayout(matrix: GpuMatrix, layout: GpuMatrix) {
    const existing = layouts.get(matrix);
    if (orders.has(matrix) || (existing && existing !== layout)) throw new Error('Incompatible feature layout.');
    indices.add(layout);
    layouts.set(matrix, layout);
    return matrix;
}

/** Carry provenance only across operations that retain every input entity in place. */
export function preserveOrder(result: GpuMatrix, input: GpuMatrix) {
    const layout = layoutOf(input);
    if (layout && result.rows !== input.rows) throw new Error('Incompatible feature layout.');
    return layout ? bindLayout(result, layout) : bindOrder(result, orderOf(input));
}

export function orderOf(matrix: GpuMatrix) {
    return orders.get(matrix);
}

export function bindOrder(matrix: GpuMatrix, ids?: FeatureOrder) {
    if (ids) {
        const existing = orders.get(matrix);
        if (layouts.has(matrix) || ids.length !== matrix.rows || (existing && !sameOrder(existing, ids)))
            throw new Error('Incompatible feature output. Expected the input feature identities.');
        orders.set(matrix, ids);
    }
    return matrix;
}

export function sameOrder(a: FeatureOrder, b: FeatureOrder) {
    return a === b || (a.length === b.length && a.every((id, i) => id === b[i]));
}

export function permutation(from?: FeatureOrder, to?: FeatureOrder) {
    if (!from && !to) return;
    if (!from || !to) throw new TypeError('Expected identified feature values. Use gpu.uploadFields for GeoJSON.');
    if (sameOrder(from, to)) return;
    if (from.length !== to.length) throw new Error('Incompatible feature sets.');
    const lookup = new Map(from.map((id, i) => [id, i]));
    return Uint32Array.from(to, id => {
        const index = lookup.get(id);
        if (index === undefined) throw new Error('Incompatible feature sets.');
        return index;
    });
}

/** Call inside an allocation scope so temporary device permutations are reclaimed. */
export async function align(gpu: GpuWorkspace, matrix: GpuMatrix, ids?: FeatureOrder) {
    const order = permutation(orderOf(matrix), ids);
    return order ? bindOrder(await gpu.gather(matrix, await gpu.upload(order)), ids) : matrix;
}
