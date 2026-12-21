import { pointOrder } from './grid';
import { buildNodes } from './bvh/points';
import type { GpuWorkspace, GpuMatrix } from '../../../workspace';
import { leafSize, itemLimit, nodeWords } from './bvh/layout';

export type SpatialStrategy = 'auto' | 'brute-force' | 'grid' | 'bvh';
export interface SpatialIndexOptions {
    /** Grid buckets or a full Morton sort. Both use the same exact box tests. */
    strategy?: Exclude<SpatialStrategy, 'brute-force'>;
}
export interface PointTree {
    order: GpuMatrix;
    nodes: GpuMatrix;
}

export function treeShape(rows: number, cols = 2) {
    const height = Math.ceil(Math.log2(Math.ceil(rows / leafSize)));
    const nodes = 2 ** (height + 1) - 1;
    return { height, nodes, bytes: nodes * nodeWords(cols) * 4 };
}

// Index construction dominates small jobs. Keep direct scans for small centroid
// sets and high-dimensional data. Prefer finer ordering for skewed point clouds.
export function chooseStrategy(
    points: GpuMatrix,
    queries: number,
    maxBytes: number,
    strategy: SpatialStrategy = 'auto',
) {
    if (strategy === 'brute-force') return strategy;
    if (strategy !== 'auto' && strategy !== 'grid' && strategy !== 'bvh')
        throw new Error('Invalid spatial search strategy.');
    if (strategy !== 'auto') return strategy;
    if (
        points.cols > 8 ||
        (points.cols > 4 && queries * points.rows < 2 ** 30) ||
        points.rows < 1024 ||
        queries * points.rows < 2 ** 27 ||
        points.rows >= itemLimit ||
        treeShape(points.rows, points.cols).bytes > maxBytes
    )
        return 'brute-force';
    return 'bvh';
}

export async function buildPointTree(
    gpu: GpuWorkspace,
    points: GpuMatrix,
    { strategy = 'auto' }: SpatialIndexOptions,
): Promise<PointTree> {
    if (points.kind !== 'f32' || points.cols < 1 || points.rows >= itemLimit)
        throw new Error('Expected an f32 point matrix within BVH limits.');
    if (strategy !== 'auto' && strategy !== 'grid' && strategy !== 'bvh')
        throw new Error('Invalid spatial index strategy.');
    const order = await pointOrder(gpu, points, strategy === 'grid');
    const nodes = await buildNodes(gpu, points, order, treeShape(points.rows, points.cols));
    return { order, nodes };
}
