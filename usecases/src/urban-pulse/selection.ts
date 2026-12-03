import type { FeatureCollection } from 'geojson';
import { RESOLUTION_BIN_COUNT } from './config';
import type { PulseResolution } from './config';
import type { PulseRecord, RankComponents } from './data';

/**
 * Bidirectional lookup between dataset-qualified pulse IDs (`nyc:1`) and
 * renderer-local feature indices (`0..N-1`) for a single map or plot.
 */
export class IndexLookup {
    private readonly pulseIdByIndex: readonly string[];
    private readonly indexByPulseId: Map<string, number>;

    public constructor(pulseIds: readonly string[]) {
        this.pulseIdByIndex = [...pulseIds];
        this.indexByPulseId = new Map<string, number>();
        pulseIds.forEach((id, index) => {
            this.indexByPulseId.set(id, index);
        });
    }

    public get size(): number {
        return this.pulseIdByIndex.length;
    }

    public idAt(index: number): string | undefined {
        return this.pulseIdByIndex[index];
    }

    public indexOf(pulseId: string): number | undefined {
        return this.indexByPulseId.get(pulseId);
    }

    public indicesToIds(indices: readonly number[]): string[] {
        const ids: string[] = [];
        for (const index of indices) {
            const id = this.pulseIdByIndex[index];
            if (id !== undefined) ids.push(id);
        }
        return ids;
    }

    public idsToIndices(pulseIds: Iterable<string>): number[] {
        const indices: number[] = [];
        for (const id of pulseIds) {
            const index = this.indexByPulseId.get(id);
            if (index !== undefined) indices.push(index);
        }
        return indices;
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

export interface RankCollectionResult {
    collection: FeatureCollection<null>;
    lookup: IndexLookup;
}

/**
 * Builds the feature collection for the linked rank scatterplot:
 * per-resolution rank on x, overall rank on y, colored by dataset.
 */
export function buildRankCollection(
    pulses: readonly PulseRecord[],
    resolution: PulseResolution,
    datasetLabels: ReadonlyMap<string, string>,
): RankCollectionResult {
    const eligible: Array<{ pulse: PulseRecord; resolutionRank: number }> = [];
    for (const pulse of pulses) {
        const resRank = computeResolutionRank(pulse, resolution);
        if (resRank !== undefined && Number.isFinite(resRank)) {
            eligible.push({ pulse, resolutionRank: Number(resRank.toFixed(4)) });
        }
    }

    const lookup = new IndexLookup(eligible.map((item) => item.pulse.id));
    const collection: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: eligible.map(({ pulse, resolutionRank }, index) => ({
            type: 'Feature',
            id: index,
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

    return { collection, lookup };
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
