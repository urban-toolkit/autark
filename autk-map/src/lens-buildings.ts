import type { AutkId } from '@urban-toolkit/autk-core';
import type { Triangles3DLayer } from './layer-triangles3D';
import { covers, crosses, extent, orient, outlines, type LensShape, type XY } from './lens-geometry';

type Triangle = [XY, XY, XY];

function inTriangle(p: XY, [a, b, c]: Triangle) {
    return orient(a, b, p) >= 0 && orient(b, c, p) >= 0 && orient(c, a, p) >= 0;
}

/** Clip the segment against the three open half-planes of an upward-facing triangle.
 * A chord between two boundary points enters the interior even without a proper edge crossing.
 */
function entersRoof(a: XY, b: XY, triangle: Triangle): boolean {
    let low = 0, high = 1;
    for (let i = 0; i < 3; i++) {
        const c = triangle[i], d = triangle[(i + 1) % 3];
        const start = orient(c, d, a), end = orient(c, d, b);
        if (start <= 0 && end <= 0) return false;
        if (start <= 0) low = Math.max(low, start / (start - end));
        if (end <= 0) high = Math.min(high, start / (start - end));
        if (low >= high) return false;
    }
    return true;
}

function circleTouches(a: XY, b: XY, shape: LensShape & { type: 'circle' }) {
    const x = b[0] - a[0],
        y = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((shape.center[0] - a[0]) * x + (shape.center[1] - a[1]) * y) / (x * x + y * y)));
    return covers(shape, [a[0] + t * x, a[1] + t * y]);
}

function matches(triangle: Triangle, shape: LensShape, paths: XY[][], whole: boolean) {
    const inside = triangle.map((p) => covers(shape, p));
    if (whole && !inside.every(Boolean)) return false;
    if (!whole && inside.some(Boolean)) return true;
    if (shape.type === 'circle')
        return (
            whole || inTriangle(shape.center, triangle) || triangle.some((a, i) => circleTouches(a, triangle[(i + 1) % 3], shape))
        );
    if (whole && shape.type === 'rectangle') return true;
    for (const path of paths)
        for (const [i, a] of path.entries()) {
            const b = path[(i + 1) % path.length];
            if (whole) {
                if (entersRoof(a, b, triangle)) return false;
            } else if (inTriangle(a, triangle) || triangle.some((c, j) => crosses(a, b, c, triangle[(j + 1) % 3]))) {
                return true;
            }
        }
    // A hole can coincide exactly with the roof boundary. Test a point strictly inside.
    const [a, b, c] = triangle;
    return whole && covers(shape, [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]);
}

/** Work from upward-facing roof triangles. A multipart building contributes one session ID. */
export function buildingMask(layer: Triangles3DLayer, shape: LensShape | null, skipped: Float32Array): Float32Array {
    if (!shape) return new Float32Array(skipped.length).fill(1);
    const rule = layer.layerRenderInfo.lensCriterion ?? 'intersects';
    const { position, indices, components } = layer;
    const point = (i: number): XY => [position[3 * indices[i]], position[3 * indices[i] + 1]];
    const paths = shape.type === 'circle' ? [] : outlines(shape);
    const [left, bottom, right, top] = extent(shape);
    const groups = new Map<AutkId, { show: boolean; area: number; x: number; y: number }>();
    let start = 0;
    for (const { autkId, nTriangles } of components) {
        if (autkId === undefined) throw new Error('Whole-building lenses require identified buildings.');
        const group = groups.get(autkId) ?? { show: rule === 'contains', area: 0, x: 0, y: 0 };
        groups.set(autkId, group);
        for (let j = start; j < nTriangles * 3; j += 3) {
            if ((rule === 'intersects' && group.show) || (rule === 'contains' && !group.show)) break;
            const a = point(j),
                b = point(j + 1),
                c = point(j + 2);
            const area = orient(a, b, c);
            if (area <= 0) continue;
            group.area += area;
            if (rule === 'centroid') {
                group.x += (area * (a[0] + b[0] + c[0])) / 3;
                group.y += (area * (a[1] + b[1] + c[1])) / 3;
                continue;
            }
            const far =
                Math.max(a[0], b[0], c[0]) < left ||
                Math.min(a[0], b[0], c[0]) > right ||
                Math.max(a[1], b[1], c[1]) < bottom ||
                Math.min(a[1], b[1], c[1]) > top;
            group.show = !far && matches([a, b, c], shape, paths, rule === 'contains');
        }
        start = nTriangles * 3;
    }
    const result = skipped.slice();
    start = 0;
    for (const { autkId, nTriangles } of components) {
        const group = groups.get(autkId!)!;
        if (rule === 'centroid') group.show = group.area > 0 && covers(shape, [group.x / group.area, group.y / group.area]);
        if (!group.show || !group.area) for (let j = start; j < nTriangles * 3; j++) result[indices[j]] = 1;
        start = nTriangles * 3;
    }
    return result;
}
