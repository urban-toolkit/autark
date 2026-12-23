import { ComputeRaycast } from '@urban-toolkit/autk-compute';
import { casterLayer, packOrigins, selectShadowCasters } from './compute-raycast';
import { buildDirectionGraph } from './compute-temporal';
import type { ShadowTriangle, ShadowVector } from './geometry';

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

/** Evaluate the graph in small direction batches. Overlap credits each unique
 * source once per ray. Retry saturated batches before counting any of their hits. */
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
    const sourceReceiverMinutes = new Map<string, number>();
    let unionReceiverMinutes = 0;
    if (candidateCasters.length && graph.nodes.length) {
        const { layer, sourceName } = casterLayer(candidateCasters, receivers[0]);
        const origins = packOrigins(receivers, receivers[0]);
        const scene = await new ComputeRaycast().prepare({ layers: [layer] });
        try {
            for (let start = 0; start < graph.nodes.length;) {
                options.signal?.throwIfAborted();
                let limit = 8;
                let size = Math.min(32, graph.nodes.length - start);
                while (true) {
                    const directions = graph.nodes.slice(start, start + size);
                    const result = await scene.run({
                        origins,
                        sampling: { type: 'directions', directions },
                        query:
                            rule === 'nearest'
                                ? { type: 'closest' }
                                : { type: 'all', maxHits: limit, distinctBy: 'feature' },
                        minDistance: 1e-7,
                        signal: options.signal,
                    });
                    if (result.truncated.some(Boolean)) {
                        if (limit === 4096)
                            throw new Error(
                                'More than 4096 buildings intersect a single ray. Reduce the attribution area.',
                            );
                        limit *= 2;
                        size = Math.max(1, Math.floor(size / 2));
                        continue;
                    }
                    result.counts.forEach((n, row) => {
                        if (!n) return;
                        const minutes = graph.nodeMultiplicity[start + (row % size)] * sampleMinutes;
                        unionReceiverMinutes += minutes;
                        for (let rank = 0; rank < n; rank++) {
                            const id = sourceName(result.hit(row, rank)!.autkId);
                            sourceReceiverMinutes.set(id, (sourceReceiverMinutes.get(id) ?? 0) + minutes);
                        }
                    });
                    start += size;
                    break;
                }
                options.onProgress?.(start, graph.nodes.length);
            }
        } finally {
            await scene.dispose();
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
        validMinutes: graph.totalDaylightSamples * sampleMinutes,
        receiverCount,
        contributions,
    };
}
