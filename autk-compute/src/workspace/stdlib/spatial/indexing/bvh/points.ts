import type { GpuWorkspace, GpuMatrix } from '../../../../workspace';
import layout from './shaders/bvh.wgsl?raw';
import construct from './shaders/point-bvh.wgsl?raw';
import { leafSize, nodeWords, boundAxes } from './layout';

// Retain the raycasting layout for XY/XYZ. Fixed arrays have scalar alignment.
export function pointLayout(cols: number) {
    return cols === 2 || cols === 3 ? layout : layout.replace(/vec3f/g, `array<f32,${boundAxes(cols)}>`);
}

export async function buildNodes(
    gpu: GpuWorkspace,
    points: GpuMatrix,
    order: GpuMatrix,
    { height, nodes: count }: { height: number; nodes: number },
) {
    const nodes = await gpu.zeros(count, nodeWords(points.cols), 'u32');
    const shader =
        pointLayout(points.cols) +
        `const AXES=${boundAxes(points.cols)}u;const DIM=${points.cols}u;const LEAF_SIZE=${leafSize}u;\n` +
        construct;
    for (let depth = height; depth >= 0; depth--) {
        const level = await gpu.upload(new Uint32Array([depth, 2 ** (height - depth)]));
        await gpu.pass({
            bindings: [points, order, nodes, level],
            writable: [nodes],
            shader,
            workgroups: Math.min(65535, Math.ceil(2 ** depth / 64)),
        });
        gpu.release(level);
    }
    return nodes;
}
