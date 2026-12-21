import { size } from '../../runtime/buffers';
import type { GpuWorkspace } from '../../workspace';
import pcg from './shaders/pcg.wgsl?raw';
import uniform from './shaders/uniform.wgsl?raw';
import shuffle from './shaders/permutation.wgsl?raw';

export interface RandomOptions {
    /** Unsigned 32-bit seed. Defaults to zero. */
    seed?: number;
    /** First stream ID. Column j uses stream + j. Defaults to zero. */
    stream?: number;
}
export interface UniformOptions extends RandomOptions {
    /** Number of independent columns. Defaults to one. */
    cols?: number;
}
export interface PermutationOptions extends RandomOptions {
    /** Number of independent permutations. Defaults to one. */
    count?: number;
}

export async function generate(
    gpu: GpuWorkspace,
    rows: number,
    cols: number,
    { seed = 0, stream = 0 }: RandomOptions,
    kind: 'f32' | 'u32',
) {
    const cells = size(rows, cols);
    if (![seed, stream].every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff) || stream + cols > 2 ** 32)
        throw new RangeError('Expected a u32 seed and stream IDs within the u32 range.');
    const params = await gpu.upload(new Uint32Array([seed, stream, rows, cols]));
    return gpu.dispatch({
        inputs: [params],
        rows,
        cols,
        kind,
        shader: pcg + '\n' + (kind === 'f32' ? uniform : shuffle),
        workgroups: Math.min(65535, Math.ceil((kind === 'f32' ? cells : cols) / 64)),
    });
}
