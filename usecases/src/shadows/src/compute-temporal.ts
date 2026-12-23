import { ComputeGpgpu } from '@urban-toolkit/autk-compute';
import type { ShadowVector } from './geometry';

/**
 * Sun-direction graph, angular clustering, associative run-stitching monoid,
 * and bounded LRU cache for accelerating multi-day and annual shadow queries
 * (Shadow Profiler, Section 6).
 */

export interface DirectionGraph {
    /** Deduplicated representative unit sun directions (daytime only, z > 0). */
    nodes: ShadowVector[];
    /** Number of times each node index occurs across all days. */
    nodeMultiplicity: number[];
    /** Per-day sequence of node indices (`-1` marks below-horizon / nighttime samples). */
    dayNodeSequences: number[][];
    /** Unique consecutive daytime edges `"u->v"` and their occurrence counts across days. */
    edgeMultiplicity: Map<string, number>;
    /** Total daytime samples across all days before clustering. */
    totalDaylightSamples: number;
    /** Ratio `totalDaylightSamples / Math.max(1, nodes.length)`. */
    compressionRatio: number;
}

/**
 * Associative continuous-shadow run summary over a contiguous time segment.
 * Supports stitching both single-step samples and multi-step accrual edges.
 */
export interface RunSegment {
    /** Uninterrupted shadow duration starting at the beginning of the segment (minutes). */
    prefix: number;
    /** Longest uninterrupted shadow duration anywhere within the segment (minutes). */
    longest: number;
    /** Uninterrupted shadow duration ending at the end of the segment (minutes). */
    suffix: number;
    /** True when the entire segment is continuously in shadow. */
    allShadow: boolean;
}

/** Combines two adjacent contiguous time segments `a` followed immediately by `b`. */
export function stitchTwoSegments(a: RunSegment, b: RunSegment): RunSegment {
    return {
        prefix: a.allShadow ? a.prefix + b.prefix : a.prefix,
        suffix: b.allShadow ? a.suffix + b.suffix : b.suffix,
        longest: Math.max(a.longest, b.longest, a.suffix + b.prefix),
        allShadow: a.allShadow && b.allShadow,
    };
}

/** Stitches an ordered sequence of contiguous segments within a single day (breaks on `null` for night). */
export function stitchDayRunSegments(segments: readonly (RunSegment | null)[]): number {
    let best = 0;
    let current: RunSegment | null = null;
    for (const seg of segments) {
        if (seg === null) {
            current = null;
            continue;
        }
        current = current === null ? seg : stitchTwoSegments(current, seg);
        if (current.longest > best) best = current.longest;
    }
    return best;
}

function normalize(v: ShadowVector): ShadowVector {
    const len = Math.hypot(v[0], v[1], v[2]);
    return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : [0, 0, 0];
}

function angularDistanceRad(a: ShadowVector, b: ShadowVector): number {
    const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    return Math.acos(dot);
}

/**
 * Clusters daytime solar directions within `toleranceDegrees` and builds the
 * sun-direction graph with node and edge multiplicities.
 *
 * Passing `toleranceDegrees = 0` deduplicates only exact (within 1e-6 rad) directions.
 */
export function buildDirectionGraph(
    dailyDirections: readonly (readonly ShadowVector[])[],
    toleranceDegrees = 5,
): DirectionGraph {
    if (!Number.isFinite(toleranceDegrees) || toleranceDegrees < 0) {
        throw new Error('Angular clustering tolerance must be finite and non-negative.');
    }
    const tolRad = Math.max(1e-6, (toleranceDegrees * Math.PI) / 180);

    const anchors: ShadowVector[] = [];
    const sumX: number[] = [];
    const sumY: number[] = [];
    const sumZ: number[] = [];
    const nodeMultiplicity: number[] = [];
    const dayNodeSequences: number[][] = [];
    const edgeMultiplicity = new Map<string, number>();
    let totalDaylightSamples = 0;

    for (const day of dailyDirections) {
        const seq: number[] = [];
        let prevNode = -1;
        for (const raw of day) {
            if (raw[2] <= 0) {
                seq.push(-1);
                prevNode = -1;
                continue;
            }
            totalDaylightSamples++;
            const dir = normalize(raw);

            // Find the closest existing cluster anchor within tolerance.
            let matched = -1;
            let bestAngle = tolRad;
            for (let i = 0; i < anchors.length; i++) {
                const angle = angularDistanceRad(dir, anchors[i]);
                if (angle <= bestAngle) {
                    bestAngle = angle;
                    matched = i;
                }
            }
            if (matched === -1) {
                matched = anchors.length;
                anchors.push(dir);
                sumX.push(0);
                sumY.push(0);
                sumZ.push(0);
                nodeMultiplicity.push(0);
            }
            sumX[matched] += dir[0];
            sumY[matched] += dir[1];
            sumZ[matched] += dir[2];
            nodeMultiplicity[matched]++;
            seq.push(matched);

            if (prevNode !== -1) {
                const edgeKey = `${prevNode}->${matched}`;
                edgeMultiplicity.set(edgeKey, (edgeMultiplicity.get(edgeKey) ?? 0) + 1);
            }
            prevNode = matched;
        }
        dayNodeSequences.push(seq);
    }

    const nodes = anchors.map((_, i) => normalize([sumX[i], sumY[i], sumZ[i]]));

    return {
        nodes,
        nodeMultiplicity,
        dayNodeSequences,
        edgeMultiplicity,
        totalDaylightSamples,
        compressionRatio: nodes.length > 0 ? totalDaylightSamples / nodes.length : 1,
    };
}

/**
 * Bounded LRU cache for per-direction receiver shadow occupancy masks (`Uint8Array`: 1 = shadow, 0 = sunlit).
 * Keys include scene revision, grid descriptor, and quantized sun direction so edited scenes never reuse stale entries.
 */
export class DirectionShadowCache {
    private readonly entries = new Map<string, Uint8Array>();

    public constructor(private readonly maxEntries = 256) {
        if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
            throw new Error('Cache maxEntries must be a positive integer.');
        }
    }

    public get size(): number {
        return this.entries.size;
    }

    public makeKey(sceneKey: string, direction: ShadowVector): string {
        const q = (n: number) => Math.round(n * 10_000);
        return `${sceneKey}|${q(direction[0])},${q(direction[1])},${q(direction[2])}`;
    }

    public get(key: string): Uint8Array | undefined {
        const value = this.entries.get(key);
        if (value === undefined) return undefined;
        // Refresh recency for LRU ordering.
        this.entries.delete(key);
        this.entries.set(key, value);
        return value;
    }

    public set(key: string, mask: Uint8Array): void {
        if (this.entries.has(key)) {
            this.entries.delete(key);
        } else if (this.entries.size >= this.maxEntries) {
            const oldestKey = this.entries.keys().next().value;
            if (oldestKey !== undefined) this.entries.delete(oldestKey);
        }
        this.entries.set(key, mask);
    }

    public clear(): void {
        this.entries.clear();
    }
}

/**
 * Evaluates a `DirectionGraph` by running `evaluateDirection` once per unique clustered
 * sun direction (with optional LRU cache reuse), then reconstructs exact per-receiver
 * mean daily gross minutes and maximum daily continuous minutes via run stitching.
 */
export async function evaluateDirectionGraph(
    receiverCount: number,
    graph: DirectionGraph,
    sampleMinutes: number,
    evaluateDirection:
        | ((direction: ShadowVector, nodeIndex: number) => Promise<Uint8Array>)
        | { batch: (directions: ShadowVector[]) => Promise<Uint8Array[]>; size: number },
    options: {
        cache?: DirectionShadowCache;
        sceneKey?: string;
        signal?: AbortSignal;
        onProgress?: (completed: number, total: number) => void;
    } = {},
): Promise<{
    grossMinutes: number[];
    continuousMinutes: number[];
    validMinutes: number;
    evaluatedNodes: number;
    cacheHits: number;
}> {
    const days = graph.dayNodeSequences.length;
    const nodeMasks = new Array<Uint8Array>(graph.nodes.length);
    let evaluatedNodes = 0;
    let cacheHits = 0;

    const batchSize = typeof evaluateDirection === 'function' ? 1 : evaluateDirection.size;
    if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error('Invalid direction batch size.');
    for (let start = 0; start < graph.nodes.length; start += batchSize) {
        options.signal?.throwIfAborted();
        const end = Math.min(graph.nodes.length, start + batchSize);
        const missing: { index: number; key?: string }[] = [];
        for (let i = start; i < end; i++) {
            const key =
                options.cache && options.sceneKey ? options.cache.makeKey(options.sceneKey, graph.nodes[i]) : undefined;
            const cached = key ? options.cache?.get(key) : undefined;
            if (cached?.length === receiverCount) {
                nodeMasks[i] = cached;
                cacheHits++;
            } else missing.push({ index: i, key });
        }
        if (missing.length) {
            const dirs = missing.map((m) => graph.nodes[m.index]);
            const masks =
                typeof evaluateDirection === 'function'
                    ? [await evaluateDirection(dirs[0], start)]
                    : await evaluateDirection.batch(dirs);
            options.signal?.throwIfAborted();
            missing.forEach(({ index, key }, j) => {
                const mask = masks[j];
                if (mask?.length !== receiverCount)
                    throw new Error('Direction evaluation mask length must match receiver count.');
                nodeMasks[index] = mask;
                if (key) options.cache?.set(key, mask);
                evaluatedNodes++;
            });
        }
        options.onProgress?.(end, graph.nodes.length);
    }
    options.signal?.throwIfAborted();
    // Replay a clustered timeline in parallel across receivers. For short
    // sequences the masks already on the host are cheaper to scan directly.
    if (graph.totalDaylightSamples >= 32 && receiverCount * graph.totalDaylightSamples >= 1_000_000) {
        const order = graph.dayNodeSequences.flatMap((day) => [...day, -1]);
        const runs = await new ComputeGpgpu().reduceRuns(nodeMasks, order, options.signal);
        return {
            grossMinutes: Array.from(runs.count, (n) => (n * sampleMinutes) / days),
            continuousMinutes: Array.from(runs.longestRun, (n) => n * sampleMinutes),
            validMinutes: graph.totalDaylightSamples * sampleMinutes,
            evaluatedNodes,
            cacheHits,
        };
    }

    const grossMinutes = new Array<number>(receiverCount).fill(0);
    const continuousMinutes = new Array<number>(receiverCount).fill(0);
    // Gross shadow: multiply each unique node's occupancy by its occurrence count across all days.
    for (let nodeIdx = 0; nodeIdx < graph.nodes.length; nodeIdx++) {
        const mult = graph.nodeMultiplicity[nodeIdx];
        if (!mult) continue;
        const mask = nodeMasks[nodeIdx];
        const weight = (mult * sampleMinutes) / days;
        for (let r = 0; r < receiverCount; r++) {
            if (mask[r]) grossMinutes[r] += weight;
        }
    }

    // Continuous shadow: stitch each day's node sequence without bridging across nights or days.
    const dayRun = new Float32Array(receiverCount);
    for (const seq of graph.dayNodeSequences) {
        dayRun.fill(0);
        for (const nodeIdx of seq) {
            if (nodeIdx < 0) {
                dayRun.fill(0);
                continue;
            }
            const mask = nodeMasks[nodeIdx];
            for (let r = 0; r < receiverCount; r++) {
                if (mask[r]) {
                    const next = dayRun[r] + sampleMinutes;
                    dayRun[r] = next;
                    if (next > continuousMinutes[r]) continuousMinutes[r] = next;
                } else {
                    dayRun[r] = 0;
                }
            }
        }
    }

    return {
        grossMinutes,
        continuousMinutes,
        validMinutes: graph.totalDaylightSamples * sampleMinutes,
        evaluatedNodes,
        cacheHits,
    };
}
