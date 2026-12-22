import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export async function histogram(gpu: GpuWorkspace, keys: GpuMatrix, bins: number) {
    if (keys.kind !== 'u32' || keys.cols !== 1) throw new Error('Expected a u32 key vector.');
    const counts = await gpu.zeros(bins, 1, 'u32');
    await gpu.scatter({
        inputs: [keys],
        outputs: [counts],
        rows: keys.rows,
        body: `if(x0[row]<${bins}u){atomicAdd(&out0[x0[row]],1u);}`,
    });
    return counts;
}
