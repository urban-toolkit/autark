import type {
    AttributionRule,
    BuildingContribution,
    SourceAttributionResult,
} from '../../../src/shadows/src/compute-attribution';
import { selectShadowCasters } from '../../../src/shadows/src/compute-raycast';
import type { ShadowTriangle, ShadowVector } from '../../../src/shadows/src/geometry';

export interface MarginalRemovalImpact {
    sourceId: string;
    /** Union shadowed ROI area (m²) with all buildings present. */
    withAreaM2: number;
    /** Union shadowed ROI area (m²) with `sourceId` removed from the scene. */
    withoutAreaM2: number;
    /** Net reduction in union shadowed ROI area (`withAreaM2 - withoutAreaM2`, always >= 0). */
    marginalAreaM2: number;
}

/**
 * Traces a ray from `receiver` toward `towardSun` against all `triangles`, returning
 * every distinct occluding `sourceId` (for `'overlap'`) as well as the nearest occluder.
 */
export function traceRaySources(
    receiver: ShadowVector,
    towardSun: ShadowVector,
    triangles: readonly ShadowTriangle[],
):
    | { status: 'no-daylight' }
    | { status: 'sunlit'; sources: string[] }
    | { status: 'shadow'; nearestSourceId: string; sources: string[] } {
    if (!receiver.every(Number.isFinite)) throw new Error('Receiver coordinates must be finite.');
    const length = Math.hypot(...towardSun);
    if (!towardSun.every(Number.isFinite) || !Number.isFinite(length) || length === 0) {
        throw new Error('Sun direction must be finite and nonzero.');
    }
    if (towardSun[2] <= 0) return { status: 'no-daylight' };

    const dx = towardSun[0] / length;
    const dy = towardSun[1] / length;
    const dz = towardSun[2] / length;

    let nearest = Infinity;
    let nearestSourceId: string | undefined;
    const hits = new Set<string>();

    for (const triangle of triangles) {
        const [a, b, c] = triangle.vertices;
        const e1x = b[0] - a[0];
        const e1y = b[1] - a[1];
        const e1z = b[2] - a[2];
        const e2x = c[0] - a[0];
        const e2y = c[1] - a[1];
        const e2z = c[2] - a[2];
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const tx = receiver[0] - a[0];
        const ty = receiver[1] - a[1];
        const tz = receiver[2] - a[2];
        const u = (tx * px + ty * py + tz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = ty * e1z - tz * e1y;
        const qy = tz * e1x - tx * e1z;
        const qz = tx * e1y - ty * e1x;
        const v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const dist = (e2x * qx + e2y * qy + e2z * qz) / det;
        if (dist > 1e-7) {
            hits.add(triangle.sourceId);
            if (dist < nearest || (dist === nearest && triangle.sourceId < (nearestSourceId ?? ''))) {
                nearest = dist;
                nearestSourceId = triangle.sourceId;
            }
        }
    }

    if (nearestSourceId === undefined) return { status: 'sunlit', sources: [] };
    return { status: 'shadow', nearestSourceId, sources: [...hits].sort() };
}

/**
 * Accumulates per-building shadow attribution over a set of ROI receivers and daily
 * sun-direction samples using exact ray-triangle reference tracing.
 */
export function accumulateSourceAttribution(
    receivers: readonly ShadowVector[],
    triangles: readonly ShadowTriangle[],
    dailyDirections: readonly (readonly ShadowVector[])[],
    sampleMinutes: number,
    cellAreaM2: number,
    options: {
        rule?: AttributionRule;
        signal?: AbortSignal;
        onProgress?: (completed: number, total: number) => void;
    } = {},
): SourceAttributionResult {
    if (!dailyDirections.length || dailyDirections.some((day) => !day.length)) {
        throw new Error('Each day needs at least one sample.');
    }
    if (!Number.isFinite(sampleMinutes) || sampleMinutes <= 0) {
        throw new Error('Sample duration must be positive.');
    }
    if (!Number.isFinite(cellAreaM2) || cellAreaM2 <= 0) {
        throw new Error('Cell area must be positive.');
    }

    const rule = options.rule ?? 'overlap';
    const days = dailyDirections.length;
    const windowMinutes = dailyDirections[0].length * sampleMinutes;
    const totalSamples = dailyDirections.reduce((sum, day) => sum + day.length, 0);
    const receiverCount = receivers.length;

    if (!receiverCount) {
        return {
            rule,
            unionShadowedAreaM2: 0,
            sumAttributedAreaM2: 0,
            windowMinutes,
            validMinutes: 0,
            receiverCount: 0,
            contributions: [],
        };
    }

    // Cull triangles that cannot possibly cast shadows onto the ROI receivers for any sample.
    const flatDirections = dailyDirections.flat();
    const candidateCasters = selectShadowCasters(triangles, receivers, flatDirections);

    const sourceReceiverMinutes = new Map<string, number>();
    let unionReceiverMinutes = 0;
    let validMinutes = 0;
    let completed = 0;

    for (const day of dailyDirections) {
        for (const direction of day) {
            options.signal?.throwIfAborted();
            if (direction[2] <= 0) {
                options.onProgress?.(++completed, totalSamples);
                continue;
            }
            validMinutes += sampleMinutes;
            for (const receiver of receivers) {
                const hit = traceRaySources(receiver, direction, candidateCasters);
                if (hit.status !== 'shadow') continue;
                unionReceiverMinutes += sampleMinutes;
                if (rule === 'nearest') {
                    sourceReceiverMinutes.set(
                        hit.nearestSourceId,
                        (sourceReceiverMinutes.get(hit.nearestSourceId) ?? 0) + sampleMinutes,
                    );
                } else {
                    for (const sourceId of hit.sources) {
                        sourceReceiverMinutes.set(sourceId, (sourceReceiverMinutes.get(sourceId) ?? 0) + sampleMinutes);
                    }
                }
            }
            options.onProgress?.(++completed, totalSamples);
        }
    }

    const areaFactor = cellAreaM2 / (days * windowMinutes);
    const unionShadowedAreaM2 = unionReceiverMinutes * areaFactor;

    let sumAttributedAreaM2 = 0;
    const contributions: BuildingContribution[] = [...sourceReceiverMinutes.entries()]
        .map(([sourceId, receiverMinutes]) => {
            const weightedAreaM2 = receiverMinutes * areaFactor;
            sumAttributedAreaM2 += weightedAreaM2;
            return {
                sourceId,
                weightedAreaM2,
                meanMinutes: receiverMinutes / (days * receiverCount),
                shareOfUnion: unionShadowedAreaM2 > 0 ? weightedAreaM2 / unionShadowedAreaM2 : 0,
            };
        })
        .sort((a, b) => b.weightedAreaM2 - a.weightedAreaM2 || (a.sourceId < b.sourceId ? -1 : 1));

    return {
        rule,
        unionShadowedAreaM2,
        sumAttributedAreaM2,
        windowMinutes,
        validMinutes,
        receiverCount,
        contributions,
    };
}

/**
 * Computes the marginal removal impact of excluding a single building (`sourceId`)
 * from the scene—distinct from overlap attribution when shadows overlap.
 */
export function computeMarginalRemovalImpact(
    receivers: readonly ShadowVector[],
    triangles: readonly ShadowTriangle[],
    sourceId: string,
    dailyDirections: readonly (readonly ShadowVector[])[],
    sampleMinutes: number,
    cellAreaM2: number,
): MarginalRemovalImpact {
    const withScene = accumulateSourceAttribution(receivers, triangles, dailyDirections, sampleMinutes, cellAreaM2, {
        rule: 'overlap',
    });
    const withoutTriangles = triangles.filter((t) => t.sourceId !== sourceId);
    const withoutScene = accumulateSourceAttribution(
        receivers,
        withoutTriangles,
        dailyDirections,
        sampleMinutes,
        cellAreaM2,
        { rule: 'overlap' },
    );
    return {
        sourceId,
        withAreaM2: withScene.unionShadowedAreaM2,
        withoutAreaM2: withoutScene.unionShadowedAreaM2,
        marginalAreaM2: Math.max(0, withScene.unionShadowedAreaM2 - withoutScene.unionShadowedAreaM2),
    };
}
