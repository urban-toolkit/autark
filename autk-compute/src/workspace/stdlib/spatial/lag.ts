import type { GpuWorkspace, GpuMatrix } from '../../workspace';

import { weightMatrices, type GpuSpatialWeights } from './weights';

export function spatialLag(gpu: GpuWorkspace, input: GpuMatrix, weights: GpuSpatialWeights) {
    const { offsets, indices, values } = weightMatrices(weights);
    const { rows } = input;
    if (
        input.kind !== 'f32' ||
        offsets.kind !== 'u32' ||
        indices.kind !== 'u32' ||
        values.kind !== 'f32' ||
        offsets.cols !== 1 ||
        offsets.rows !== rows + 1 ||
        values.cols !== 1 ||
        indices.rows * indices.cols !== values.rows
    )
        throw new Error('Spatial weights must match input rows and edge count.');
    return gpu.neighborReduce(input, { offsets, indices }, 'sum', { weights: values });
}
