import type { GpuMatrix, GpuWorkspace } from '../../workspace';

import { outputSize } from './scan';

export async function compact(gpu: GpuWorkspace, x: GpuMatrix, mask: GpuMatrix) {
    if (mask.kind !== 'u32' || mask.cols !== 1 || mask.rows !== x.rows)
        throw new Error('Expected one u32 mask value per row.');
    const flags = await gpu.map({ inputs: [mask], rows: x.rows, cols: 1, kind: 'u32', body: 'return u32(x0[i]!=0u);' });
    const prefix = await gpu.scan(flags);
    const rows = await outputSize(gpu, prefix);
    if (!rows) return null;
    const ids = await gpu.zeros(rows, 1, 'u32');
    await gpu.scatter({
        inputs: [flags, prefix],
        outputs: [ids],
        rows: x.rows,
        body: 'if(x0[row]!=0u){atomicStore(&out0[x1[row]-1u],row);}',
    });
    return gpu.gather(x, ids);
}
