import type { AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { RESOLUTION_BIN_COUNT } from './config';
import type { PulseResolution } from './config';
import type { PulseRecord, RankComponents } from './data';

/** An empty brush stays active. A nonempty brush with no surviving keys is stale. */
export function restorePulseKeys(saved: readonly string[], available: Iterable<string>): string[] | null {
    if (!saved.length) return [];
    const keys = new Set(available);
    const found = saved.filter(id => keys.has(id));
    return found.length ? found : null;
}

// One domain-key boundary for both cities and every projection of their pulses.
export class PulseIndex {
    private readonly byKey = new Map<string, PulseRecord>();
    private readonly bySession = new Map<AutkId, string>();

    constructor(pulses: readonly PulseRecord[]) {
        for (const pulse of pulses) {
            if (this.byKey.has(pulse.id) || this.bySession.has(pulse.autkId)) {
                throw new Error(`Duplicate pulse identity for "${pulse.id}".`);
            }
            this.byKey.set(pulse.id, pulse);
            this.bySession.set(pulse.autkId, pulse.id);
        }
    }

    get(key: string) { return this.byKey.get(key); }

    sessionIds(keys: Iterable<string>): AutkId[] {
        const ids: AutkId[] = [];
        for (const key of keys) {
            const pulse = this.get(key);
            if (pulse) ids.push(pulse.autkId);
        }
        return ids;
    }

    pulseIds(ids: readonly AutkId[]): string[] {
        const keys: string[] = [];
        for (const id of ids) {
            const key = this.bySession.get(id);
            if (key !== undefined) keys.push(key);
        }
        return keys;
    }
}

/**
 * Derives the three per-resolution rank components `[mean(Bs), mean(Bm), max(normalized Bf)]`
 * and returns their L2 norm. Returns `undefined` when the resolution is missing.
 */
export function computeResolutionRankComponents(
    pulse: PulseRecord,
    resolution: PulseResolution,
): RankComponents | undefined {
    const precomputed = pulse.rankByResolution[resolution];
    if (precomputed) return precomputed;

    const beats = pulse.beats[resolution];
    const expected = RESOLUTION_BIN_COUNT[resolution];
    if (!beats || beats.fn.length !== expected || beats.maxTime.length !== expected || beats.sigMaxTime.length !== expected) {
        return undefined;
    }

    let sumBs = 0;
    let sumBm = 0;
    let maxBf = 0;
    for (let i = 0; i < expected; i++) {
        sumBs += beats.sigMaxTime[i];
        sumBm += beats.maxTime[i];
        if (beats.fn[i] > maxBf) maxBf = beats.fn[i];
    }
    return [sumBs / expected, sumBm / expected, maxBf];
}

export function computeResolutionRank(
    pulse: PulseRecord,
    resolution: PulseResolution,
): number | undefined {
    const components = computeResolutionRankComponents(pulse, resolution);
    if (!components) return undefined;
    const [meanBs, meanBm, maxBf] = components;
    return Math.hypot(meanBs, meanBm, maxBf);
}

/**
 * Builds the feature collection for the linked rank scatterplot:
 * per-resolution rank on x, overall rank on y, colored by dataset.
 */
export function buildRankCollection(
    pulses: readonly PulseRecord[],
    resolution: PulseResolution,
    datasetLabels: ReadonlyMap<string, string>,
): FeatureCollection<null> {
    const eligible: Array<{ pulse: PulseRecord; resolutionRank: number }> = [];
    for (const pulse of pulses) {
        const resRank = computeResolutionRank(pulse, resolution);
        if (resRank !== undefined && Number.isFinite(resRank)) {
            eligible.push({ pulse, resolutionRank: Number(resRank.toFixed(4)) });
        }
    }

    return {
        type: 'FeatureCollection',
        features: eligible.map(({ pulse, resolutionRank }, index) => ({
            type: 'Feature',
            id: index,
            autkId: pulse.autkId,
            geometry: null,
            properties: {
                pulseId: pulse.id,
                datasetId: pulse.datasetId,
                dataset: datasetLabels.get(pulse.datasetId) ?? pulse.datasetId,
                name: pulse.name,
                resolutionRank,
                overallRank: Number(pulse.overallRank.toFixed(4)),
            },
        })),
    };
}

/**
 * Replaces only the selected IDs belonging to `datasetId` while preserving
 * selections in all other datasets.
 */
export function replaceDatasetSelection(
    current: ReadonlySet<string>,
    datasetId: string,
    nextDatasetIds: readonly string[],
): Set<string> {
    const updated = new Set<string>();
    const prefix = `${datasetId}:`;
    for (const id of current) {
        if (!id.startsWith(prefix)) {
            updated.add(id);
        }
    }
    for (const id of nextDatasetIds) {
        updated.add(id);
    }
    return updated;
}
