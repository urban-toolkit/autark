import { selectShadowCasters } from './casters';
import { buildDirectionGraph } from './direction-graph';
import type { ShadowTriangle, ShadowVector } from './reference';

/**
 * Attribution rule for crediting shadow occupancy when multiple buildings occlude
 * the same receiver-to-sun ray:
 * - `'overlap'`: every occluding building along the ray is credited (per-source area
 *   may overlap, so the sum of building contributions can exceed the union ROI shadow).
 * - `'nearest'`: only the closest occluding building along the ray is credited
 *   (contributions partition the union shadowed area).
 */
export type AttributionRule = 'overlap' | 'nearest';

export interface BuildingContribution {
    sourceId: string;
    /** Time-weighted ROI area (m²) attributed to this building under the active rule. */
    weightedAreaM2: number;
    /** Mean attributed shadow minutes per ROI receiver per day. */
    meanMinutes: number;
    /** Ratio of this building's attributed area to the union shadowed ROI area. */
    shareOfUnion: number;
}

export interface SourceAttributionResult {
    rule: AttributionRule;
    /** Time-weighted union shadowed area of the ROI (m²). */
    unionShadowedAreaM2: number;
    /** Sum of all per-building attributed areas (m²); may exceed union under `'overlap'`. */
    sumAttributedAreaM2: number;
    /** Per-day analysis window duration in minutes (`1` for instantaneous). */
    windowMinutes: number;
    /** Total daylight minutes sampled across all days. */
    validMinutes: number;
    /** Number of ROI receivers evaluated. */
    receiverCount: number;
    /** Per-building contributions sorted descending by `weightedAreaM2`. */
    contributions: BuildingContribution[];
}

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
): { status: 'no-daylight' } | { status: 'sunlit'; sources: string[] } | { status: 'shadow'; nearestSourceId: string; sources: string[] } {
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
        const e1x = b[0] - a[0]; const e1y = b[1] - a[1]; const e1z = b[2] - a[2];
        const e2x = c[0] - a[0]; const e2y = c[1] - a[1]; const e2z = c[2] - a[2];
        const px = dy * e2z - dz * e2y;
        const py = dz * e2x - dx * e2z;
        const pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const tx = receiver[0] - a[0]; const ty = receiver[1] - a[1]; const tz = receiver[2] - a[2];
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
    if (!dailyDirections.length || dailyDirections.some(day => !day.length)) {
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
                        sourceReceiverMinutes.set(
                            sourceId,
                            (sourceReceiverMinutes.get(sourceId) ?? 0) + sampleMinutes,
                        );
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

interface BuildingCluster {
    sourceId: string;
    xmin: number;
    xmax: number;
    ymin: number;
    ymax: number;
    zmin: number;
    zmax: number;
    triangles: ShadowTriangle[];
}

function buildBuildingClusters(triangles: readonly ShadowTriangle[]): BuildingCluster[] {
    const map = new Map<string, BuildingCluster>();
    for (const tri of triangles) {
        let cluster = map.get(tri.sourceId);
        if (!cluster) {
            cluster = {
                sourceId: tri.sourceId,
                xmin: Infinity, xmax: -Infinity,
                ymin: Infinity, ymax: -Infinity,
                zmin: Infinity, zmax: -Infinity,
                triangles: [],
            };
            map.set(tri.sourceId, cluster);
        }
        for (const [x, y, z] of tri.vertices) {
            if (x < cluster.xmin) cluster.xmin = x;
            if (x > cluster.xmax) cluster.xmax = x;
            if (y < cluster.ymin) cluster.ymin = y;
            if (y > cluster.ymax) cluster.ymax = y;
            if (z < cluster.zmin) cluster.zmin = z;
            if (z > cluster.zmax) cluster.zmax = z;
        }
        cluster.triangles.push(tri);
    }
    return [...map.values()];
}

function rayHitsBox(
    ro: ShadowVector,
    invDx: number,
    invDy: number,
    invDz: number,
    box: BuildingCluster,
): boolean {
    const tx1 = (box.xmin - ro[0]) * invDx;
    const tx2 = (box.xmax - ro[0]) * invDx;
    let tmin = Math.min(tx1, tx2);
    let tmax = Math.max(tx1, tx2);

    const ty1 = (box.ymin - ro[1]) * invDy;
    const ty2 = (box.ymax - ro[1]) * invDy;
    tmin = Math.max(tmin, Math.min(ty1, ty2));
    tmax = Math.min(tmax, Math.max(ty1, ty2));

    const tz1 = (box.zmin - ro[2]) * invDz;
    const tz2 = (box.zmax - ro[2]) * invDz;
    tmin = Math.max(tmin, Math.min(tz1, tz2));
    tmax = Math.min(tmax, Math.max(tz1, tz2));

    return tmax >= Math.max(1e-7, tmin);
}

function traceRayClusters(
    receiver: ShadowVector,
    dx: number,
    dy: number,
    dz: number,
    invDx: number,
    invDy: number,
    invDz: number,
    clusters: readonly BuildingCluster[],
): { nearestSourceId: string; sources: string[] } | null {
    let nearest = Infinity;
    let nearestSourceId: string | undefined;
    const hits: string[] = [];

    for (const cluster of clusters) {
        if (!rayHitsBox(receiver, invDx, invDy, invDz, cluster)) continue;
        let clusterNearest = Infinity;
        for (const triangle of cluster.triangles) {
            const [a, b, c] = triangle.vertices;
            const e1x = b[0] - a[0]; const e1y = b[1] - a[1]; const e1z = b[2] - a[2];
            const e2x = c[0] - a[0]; const e2y = c[1] - a[1]; const e2z = c[2] - a[2];
            const px = dy * e2z - dz * e2y;
            const py = dz * e2x - dx * e2z;
            const pz = dx * e2y - dy * e2x;
            const det = e1x * px + e1y * py + e1z * pz;
            if (Math.abs(det) < 1e-12) continue;
            const tx = receiver[0] - a[0]; const ty = receiver[1] - a[1]; const tz = receiver[2] - a[2];
            const u = (tx * px + ty * py + tz * pz) / det;
            if (u < 0 || u > 1) continue;
            const qx = ty * e1z - tz * e1y;
            const qy = tz * e1x - tx * e1z;
            const qz = tx * e1y - ty * e1x;
            const v = (dx * qx + dy * qy + dz * qz) / det;
            if (v < 0 || u + v > 1) continue;
            const dist = (e2x * qx + e2y * qy + e2z * qz) / det;
            if (dist > 1e-7 && dist < clusterNearest) {
                clusterNearest = dist;
            }
        }
        if (clusterNearest < Infinity) {
            hits.push(cluster.sourceId);
            if (clusterNearest < nearest || (clusterNearest === nearest && cluster.sourceId < (nearestSourceId ?? ''))) {
                nearest = clusterNearest;
                nearestSourceId = cluster.sourceId;
            }
        }
    }

    return nearestSourceId === undefined ? null : { nearestSourceId, sources: hits };
}

/**
 * Non-blocking, AABB-accelerated, direction-clustered source attribution for interactive
 * browser workloads. Yields to the event loop between unique solar directions so the UI
 * stays responsive and cancellation takes effect immediately.
 */
export async function accumulateSourceAttributionAsync(
    receivers: readonly ShadowVector[],
    triangles: readonly ShadowTriangle[],
    dailyDirections: readonly (readonly ShadowVector[])[],
    sampleMinutes: number,
    cellAreaM2: number,
    options: {
        rule?: AttributionRule;
        clusterToleranceDegrees?: number;
        signal?: AbortSignal;
        onProgress?: (completed: number, total: number) => void;
    } = {},
): Promise<SourceAttributionResult> {
    if (!dailyDirections.length || dailyDirections.some(day => !day.length)) {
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

    const graph = buildDirectionGraph(dailyDirections, options.clusterToleranceDegrees ?? 2);
    const candidateCasters = selectShadowCasters(triangles, receivers, graph.nodes);
    const clusters = buildBuildingClusters(candidateCasters);

    const sourceReceiverMinutes = new Map<string, number>();
    let unionReceiverMinutes = 0;

    for (let nodeIdx = 0; nodeIdx < graph.nodes.length; nodeIdx++) {
        options.signal?.throwIfAborted();
        const mult = graph.nodeMultiplicity[nodeIdx];
        if (!mult) continue;
        const dir = graph.nodes[nodeIdx];
        const dx = dir[0]; const dy = dir[1]; const dz = dir[2];
        const invDx = Math.abs(dx) > 1e-12 ? 1 / dx : 1e12;
        const invDy = Math.abs(dy) > 1e-12 ? 1 / dy : 1e12;
        const invDz = Math.abs(dz) > 1e-12 ? 1 / dz : 1e12;
        const weightMin = mult * sampleMinutes;

        for (const receiver of receivers) {
            const hit = traceRayClusters(receiver, dx, dy, dz, invDx, invDy, invDz, clusters);
            if (!hit) continue;
            unionReceiverMinutes += weightMin;
            if (rule === 'nearest') {
                sourceReceiverMinutes.set(
                    hit.nearestSourceId,
                    (sourceReceiverMinutes.get(hit.nearestSourceId) ?? 0) + weightMin,
                );
            } else {
                for (const sourceId of hit.sources) {
                    sourceReceiverMinutes.set(
                        sourceId,
                        (sourceReceiverMinutes.get(sourceId) ?? 0) + weightMin,
                    );
                }
            }
        }

        options.onProgress?.(nodeIdx + 1, graph.nodes.length);
        // Yield to keep the browser UI responsive and allow instant cancellation.
        await new Promise<void>(resolve => setTimeout(resolve, 0));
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
        validMinutes: graph.totalDaylightSamples * sampleMinutes,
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
    const withScene = accumulateSourceAttribution(receivers, triangles, dailyDirections, sampleMinutes, cellAreaM2, { rule: 'overlap' });
    const withoutTriangles = triangles.filter((t) => t.sourceId !== sourceId);
    const withoutScene = accumulateSourceAttribution(receivers, withoutTriangles, dailyDirections, sampleMinutes, cellAreaM2, { rule: 'overlap' });
    return {
        sourceId,
        withAreaM2: withScene.unionShadowedAreaM2,
        withoutAreaM2: withoutScene.unionShadowedAreaM2,
        marginalAreaM2: Math.max(0, withScene.unionShadowedAreaM2 - withoutScene.unionShadowedAreaM2),
    };
}
