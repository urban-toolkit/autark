/** Slow, independent ray/triangle reference for validating instantaneous shadow calculations.
 * Coordinates are local Cartesian meters (x east, y north, z up). The light direction points
 * from the receiver toward the sun. This is an oracle for small scenes, not the production engine.
 */
export type ShadowVector = readonly [number, number, number];

export interface ShadowTriangle {
    /** Stable identity of the building or other shadow-casting object. */
    sourceId: string;
    vertices: readonly [ShadowVector, ShadowVector, ShadowVector];
}

export type InstantShadow =
    | { status: 'sunlit' }
    | { status: 'shadow'; sourceId: string }
    | { status: 'no-daylight' };

/** Trace a ray to the closest triangle. Nighttime is distinct from an illuminated point. */
export function traceInstantShadow(receiver: ShadowVector, towardSun: ShadowVector, triangles: readonly ShadowTriangle[]): InstantShadow {
    if (!receiver.every(Number.isFinite)) throw new Error('Receiver coordinates must be finite.');
    const length = Math.hypot(...towardSun);
    if (!towardSun.every(Number.isFinite) || !Number.isFinite(length) || length === 0) {
        throw new Error('Sun direction must be finite and nonzero.');
    }
    for (const triangle of triangles) {
        if (!triangle.sourceId.trim()) throw new Error('Each triangle needs a source ID.');
        if (triangle.vertices.some(vertex => !vertex.every(Number.isFinite))) {
            throw new Error('Triangle vertices must be finite.');
        }
    }
    if (towardSun[2] <= 0) return { status: 'no-daylight' };

    const direction = towardSun.map(value => value / length);
    let nearest = Infinity;
    let sourceId: string | undefined;
    for (const triangle of triangles) {
        const [a, b, c] = triangle.vertices;
        const edge1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const edge2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const p = [direction[1] * edge2[2] - direction[2] * edge2[1],
            direction[2] * edge2[0] - direction[0] * edge2[2],
            direction[0] * edge2[1] - direction[1] * edge2[0]];
        const det = edge1[0] * p[0] + edge1[1] * p[1] + edge1[2] * p[2];
        if (Math.abs(det) < 1e-12) continue;
        const t = [receiver[0] - a[0], receiver[1] - a[1], receiver[2] - a[2]];
        const u = (t[0] * p[0] + t[1] * p[1] + t[2] * p[2]) / det;
        if (u < 0 || u > 1) continue;
        const q = [t[1] * edge1[2] - t[2] * edge1[1], t[2] * edge1[0] - t[0] * edge1[2], t[0] * edge1[1] - t[1] * edge1[0]];
        const v = (direction[0] * q[0] + direction[1] * q[1] + direction[2] * q[2]) / det;
        if (v < 0 || u + v > 1) continue;
        const distance = (edge2[0] * q[0] + edge2[1] * q[1] + edge2[2] * q[2]) / det;
        // Ignore intersections at the receiver itself; ties are stable across input order.
        if (distance > 1e-7 && (distance < nearest || (distance === nearest && triangle.sourceId < (sourceId ?? '')))) {
            nearest = distance;
            sourceId = triangle.sourceId;
        }
    }
    return sourceId === undefined ? { status: 'sunlit' } : { status: 'shadow', sourceId };
}
