import { boundAxes } from './bvh/layout';
import type { GpuWorkspace, GpuMatrix } from '../../../workspace';

// Interleave normalized coordinate bits. Quantization affects locality only.
// Each leaf box below is computed from its actual points, including outliers.
export async function pointOrder(gpu: GpuWorkspace, points: GpuMatrix, grid: boolean) {
    const { rows, cols } = points;
    const axes = boundAxes(cols);
    const bits = grid ? Math.max(1, Math.floor(Math.log2(rows) / axes)) : Math.min(24, Math.floor(32 / axes));
    const side = 2 ** bits;
    const lo = await gpu.reduce(points, 'min');
    const hi = await gpu.reduce(points, 'max');
    const keys = await gpu.map({
        inputs: [points, lo, hi],
        rows,
        cols: 1,
        kind: 'u32',
        body: `
        var key=0u;
        for(var axis=0u;axis<${axes}u;axis++){
            let span=x2[axis]-x1[axis];
            if(span>0.0){
                let u=(x0[i*${cols}u+axis]-x1[axis])/span;
                let cell=min(u32(u*${side}.0),${side - 1}u);
                for(var bit=0u;bit<${bits}u;bit++){
                    key|=((cell>>bit)&1u)<<(bit*${axes}u+axis);
                }
            }
        }
        return key;`,
    });
    if (!grid) return gpu.argsort(keys);
    const counts = await gpu.histogram(keys, side ** axes);
    const cursors = await gpu.scan(counts, { exclusive: true });
    const order = await gpu.zeros(rows, 1, 'u32');
    await gpu.scatter({
        inputs: [keys],
        outputs: [cursors, order],
        rows,
        body: `
        let slot=atomicAdd(&out0[x0[row]],1u);
        atomicStore(&out1[slot],row);`,
    });
    return order;
}
