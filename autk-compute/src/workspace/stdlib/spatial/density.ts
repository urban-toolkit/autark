import type { GpuMatrix, GpuWorkspace } from '../../workspace';
import { squaredDistance } from './distances';

/** Evaluate an isotropic Gaussian mixture without allocating a pairwise matrix. */
export function kernelDensity(gpu: GpuWorkspace, queries: GpuMatrix, samples: GpuMatrix, bandwidth: number) {
    const distance = squaredDistance(queries, samples);
    const factor = Math.fround(0.5 / (bandwidth * bandwidth));
    const scale = Math.fround(Math.exp(-queries.cols * Math.log(Math.sqrt(2 * Math.PI) * bandwidth)) / samples.rows);
    if (!(bandwidth > 0 && factor > 0 && scale > 0 && Number.isFinite(scale) && Number.isFinite(factor)))
        throw new RangeError('Expected a positive bandwidth and representable Gaussian normalization.');
    return gpu.map({
        inputs: [queries, samples],
        rows: queries.rows,
        cols: 1,
        body: `var density=0.0;
        for(var c=0u;c<${samples.rows}u;c++){
            ${distance}
            density+=exp(-${factor.toExponential()}*score);
        }
        return density*${scale.toExponential()};`,
    });
}
