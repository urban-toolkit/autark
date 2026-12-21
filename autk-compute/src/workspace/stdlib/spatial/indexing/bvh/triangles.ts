import type { PackedTriangles } from '../../../geometry/triangles';
import { leafSize, itemLimit } from './layout';

/** Build depth-first nodes and reorder packed triangles in place. A missed box
 * skips every descendant without a per-ray stack on the GPU. */
export function buildTriangleBvh({ triangles, words, count }: PackedTriangles): Uint32Array {
    if (count >= itemLimit) throw new RangeError('Triangle count exceeds BVH limits.');
    // Partition in-place at the midpoint of the widest axis. Fall back to
    // balanced halves for coincident centroids and highly skewed splits.
    const bounds = new Float32Array((count + 1) * 8);
    const links = new Uint32Array(bounds.buffer);
    let used = 0;
    function node(first: number, end: number) {
        const k = used++ * 8;
        bounds.fill(Infinity, k, k + 3);
        bounds.fill(-Infinity, k + 4, k + 7);
        for (let i = first * 12; i < end * 12; i += 4)
            for (let a = 0; a < 3; a++) {
                bounds[k + a] = Math.min(bounds[k + a], triangles[i + a]);
                bounds[k + 4 + a] = Math.max(bounds[k + 4 + a], triangles[i + a]);
            }
        if (end - first <= leafSize) {
            links[k + 7] = (end - first) * itemLimit + first;
        } else {
            let axis = 0;
            for (let a = 1; a < 3; a++)
                if (bounds[k + 4 + a] - bounds[k + a] > bounds[k + 4 + axis] - bounds[k + axis]) axis = a;
            const split = 1.5 * (bounds[k + axis] + bounds[k + 4 + axis]);
            let mid = first;
            for (let i = first; i < end; i++) {
                const v = i * 12 + axis;
                if (triangles[v] + triangles[v + 4] + triangles[v + 8] >= split) continue;
                if (i !== mid)
                    for (let a = 0; a < 12; a++) {
                        const temp = words[mid * 12 + a];
                        words[mid * 12 + a] = words[i * 12 + a];
                        words[i * 12 + a] = temp;
                    }
                mid++;
            }
            if (Math.min(mid - first, end - mid) < (end - first) / 4) mid = Math.floor((first + end) / 2);
            node(first, mid);
            node(mid, end);
        }
        links[k + 3] = used;
    }
    node(0, count);
    return links.slice(0, used * 8);
}
