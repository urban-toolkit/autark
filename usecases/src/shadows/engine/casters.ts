import type { ShadowTriangle, ShadowVector } from './reference';

/**
 * Conservatively select loaded triangles that could shade any receiver for any
 * sampled sun direction. Project each triangle down to the lowest receiver
 * height; the swept bounding box also covers shadows on elevated receivers.
 * False positives are allowed, but no finite-distance cutoff is applied.
 */
export function selectShadowCasters(
    triangles: readonly ShadowTriangle[], receivers: readonly ShadowVector[], directions: readonly ShadowVector[],
): ShadowTriangle[] {
    if (!receivers.length) return [];
    let xmin = Infinity; let xmax = -Infinity; let ymin = Infinity; let ymax = -Infinity; let ground = Infinity;
    for (const [x, y, z] of receivers) {
        if (![x, y, z].every(Number.isFinite)) throw new Error('Receiver coordinates must be finite.');
        xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
        ymin = Math.min(ymin, y); ymax = Math.max(ymax, y); ground = Math.min(ground, z);
    }
    const daylight = directions.filter(direction => direction[2] > 0);
    return triangles.filter(({ vertices }) => daylight.some(([sx, sy, sz]) => {
        let left = Infinity; let right = -Infinity; let bottom = Infinity; let top = -Infinity;
        for (const [x, y, z] of vertices) {
            const distance = Math.max(0, z - ground) / sz;
            const projectedX = x - sx * distance;
            const projectedY = y - sy * distance;
            left = Math.min(left, x, projectedX); right = Math.max(right, x, projectedX);
            bottom = Math.min(bottom, y, projectedY); top = Math.max(top, y, projectedY);
        }
        return right >= xmin && left <= xmax && top >= ymin && bottom <= ymax;
    }));
}
