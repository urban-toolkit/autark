import { allocateFeatureId, type AutkId } from '@urban-toolkit/autk-core';
import { AutkComputeEngine, type FeatureTriangleLayer } from '@urban-toolkit/autk-compute';
import type { InstantShadow, ShadowTriangle, ShadowVector } from './geometry';

// Building names are stable domain keys. Compute owns triangle packing and resolves hits by autkId.
export function casterLayer(triangles: readonly ShadowTriangle[], origin?: ShadowVector) {
    const sources = new Map<AutkId, string>();
    const ids = new Map<string, AutkId>();
    const missing = new Set<string>();
    for (const { sourceId, autkId } of triangles) {
        if (!sourceId.trim()) throw new Error('Each triangle needs a source ID.');
        if (autkId === undefined) {
            missing.add(sourceId);
            continue;
        }
        if ((sources.has(autkId) && sources.get(autkId) !== sourceId) ||
            (ids.has(sourceId) && ids.get(sourceId) !== autkId))
            throw new Error('Conflicting building identities.');
        sources.set(autkId, sourceId);
        ids.set(sourceId, autkId);
    }
    // Preserve the lexical tie break for synthetic walls regardless of triangle order.
    for (const key of [...missing].sort()) {
        if (ids.has(key)) continue;
        let id = allocateFeatureId();
        while (sources.has(id)) id = allocateFeatureId();
        ids.set(key, id);
        sources.set(id, key);
    }
    const local = ([x, y, z]: ShadowVector): ShadowVector =>
        origin ? [x - origin[0], y - origin[1], z - origin[2]] : [x, y, z];
    const layer: FeatureTriangleLayer = {
        id: 'buildings',
        triangles: triangles.map(({ sourceId, vertices, autkId }) => ({
            autkId: autkId ?? ids.get(sourceId)!,
            vertices: origin ? [local(vertices[0]), local(vertices[1]), local(vertices[2])] : vertices,
        })),
    };
    return { layer, sourceName: (id: AutkId) => sources.get(id)! };
}

export function packOrigins(receivers: readonly ShadowVector[], origin: ShadowVector) {
    const points = new Float32Array(receivers.length * 3);
    receivers.forEach((r, i) => {
        for (let a = 0; a < 3; a++) points[i * 3 + a] = r[a] - origin[a];
    });
    return points;
}

/** Identify the nearest sun blocker for every receiver, including coincident buildings. */
export async function computeInstantShadows(
    receivers: readonly ShadowVector[],
    towardSun: ShadowVector,
    triangles: readonly ShadowTriangle[],
): Promise<InstantShadow[]> {
    const length = Math.hypot(...towardSun);
    if (!towardSun.every(Number.isFinite) || !Number.isFinite(length) || length === 0) {
        throw new Error('Sun direction must be finite and nonzero.');
    }
    if (receivers.some((point) => !point.every(Number.isFinite)))
        throw new Error('Receiver coordinates must be finite.');
    for (const triangle of triangles) {
        if (!triangle.sourceId.trim()) throw new Error('Each triangle needs a source ID.');
        if (triangle.vertices.some((vertex) => !vertex.every(Number.isFinite)))
            throw new Error('Triangle vertices must be finite.');
    }
    if (towardSun[2] <= 0) return receivers.map(() => ({ status: 'no-daylight' }));
    if (!triangles.length) return receivers.map(() => ({ status: 'sunlit' }));
    if (!receivers.length) return [];

    const { layer, sourceName } = casterLayer(triangles, receivers[0]);
    const result = await new AutkComputeEngine().raycastPipeline({
        layers: [layer],
        origins: packOrigins(receivers, receivers[0]),
        sampling: { type: 'direction', direction: towardSun },
        query: { type: 'closest' },
        minDistance: 1e-5,
    });
    return Array.from(result.counts, (_, i) => {
        const hit = result.hit(i);
        return hit ? { status: 'shadow', sourceId: sourceName(hit.autkId) } : { status: 'sunlit' };
    });
}

/**
 * Conservatively select loaded triangles that could shade any receiver for any
 * sampled sun direction. Project each triangle down to the lowest receiver
 * height; the swept bounding box also covers shadows on elevated receivers.
 * False positives are allowed, but no finite-distance cutoff is applied.
 */
export function selectShadowCasters(
    triangles: readonly ShadowTriangle[],
    receivers: readonly ShadowVector[],
    directions: readonly ShadowVector[],
): ShadowTriangle[] {
    if (!receivers.length) return [];
    let xmin = Infinity;
    let xmax = -Infinity;
    let ymin = Infinity;
    let ymax = -Infinity;
    let ground = Infinity;
    for (const [x, y, z] of receivers) {
        if (![x, y, z].every(Number.isFinite)) throw new Error('Receiver coordinates must be finite.');
        xmin = Math.min(xmin, x);
        xmax = Math.max(xmax, x);
        ymin = Math.min(ymin, y);
        ymax = Math.max(ymax, y);
        ground = Math.min(ground, z);
    }
    const daylight = directions.filter((direction) => direction[2] > 0);
    return triangles.filter(({ vertices }) =>
        daylight.some(([sx, sy, sz]) => {
            let left = Infinity;
            let right = -Infinity;
            let bottom = Infinity;
            let top = -Infinity;
            for (const [x, y, z] of vertices) {
                const distance = Math.max(0, z - ground) / sz;
                const projectedX = x - sx * distance;
                const projectedY = y - sy * distance;
                left = Math.min(left, x, projectedX);
                right = Math.max(right, x, projectedX);
                bottom = Math.min(bottom, y, projectedY);
                top = Math.max(top, y, projectedY);
            }
            return right >= xmin && left <= xmax && top >= ymin && bottom <= ymax;
        }),
    );
}
