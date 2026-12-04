import type { FeatureCollection } from 'geojson';
import { RESOLUTION_BIN_COUNT, RESOLUTION_LABELS, RESOLUTION_ORDER } from './config';
import type { PulseResolution } from './config';
import type { PulseRecord } from './data';
import { IndexLookup } from './selection';

export type SimilarityCityScope = 'both' | 'same' | 'other';

export interface SimilarityMatch {
    pulse: PulseRecord;
    distance: number;
    matchOrder: number;
    referenceId: string;
    comparedResolutions: PulseResolution[];
    comparedBinCount: number;
}

export interface SimilaritySearchResult {
    references: PulseRecord[];
    matches: SimilarityMatch[];
    incomparableCount: number;
    /** Resolutions compared for the returned matches (or empty when none are comparable). */
    comparedResolutions: PulseResolution[];
    comparedBinCount: number;
}

function hasCompleteResolution(pulse: PulseRecord, resolution: PulseResolution): boolean {
    const beats = pulse.beats[resolution];
    const expected = RESOLUTION_BIN_COUNT[resolution];
    return Boolean(
        beats
        && beats.fn.length === expected
        && beats.maxTime.length === expected
        && beats.sigMaxTime.length === expected,
    );
}

/**
 * Computes the Euclidean distance between two pulses across all common complete
 * resolutions using aligned `maxTime`, `sigMaxTime`, and normalized `fn` sequences.
 * Returns `null` if the two pulses share no complete resolution (incomparable).
 */
export function computePulseDistance(
    a: PulseRecord,
    b: PulseRecord,
): { distance: number; comparedResolutions: PulseResolution[]; comparedBinCount: number } | null {
    const comparedResolutions: PulseResolution[] = [];
    let sumSq = 0;
    let comparedBinCount = 0;

    for (const resolution of RESOLUTION_ORDER) {
        if (!hasCompleteResolution(a, resolution) || !hasCompleteResolution(b, resolution)) {
            continue;
        }
        const beatsA = a.beats[resolution]!;
        const beatsB = b.beats[resolution]!;
        const n = RESOLUTION_BIN_COUNT[resolution];

        comparedResolutions.push(resolution);
        comparedBinCount += n;

        for (let i = 0; i < n; i++) {
            const dMax = beatsA.maxTime[i] - beatsB.maxTime[i];
            const dSig = beatsA.sigMaxTime[i] - beatsB.sigMaxTime[i];
            const dFn = beatsA.fn[i] - beatsB.fn[i];
            sumSq += dMax * dMax + dSig * dSig + dFn * dFn;
        }
    }

    if (comparedResolutions.length === 0) {
        return null;
    }

    return {
        distance: Math.sqrt(sumSq),
        comparedResolutions,
        comparedBinCount,
    };
}

/**
 * Assigns each candidate to its nearest comparable map reference matching `cityScope`; references are omitted as
 * candidates. Incomparable candidates are excluded, never given distance 0.
 * Reference and candidate ties are broken by stable dataset-qualified pulse ID.
 */
export function searchSimilarPulses(
    reference: PulseRecord | readonly PulseRecord[],
    candidates: readonly PulseRecord[],
    cityScope: SimilarityCityScope = 'both',
): SimilaritySearchResult {
    const references: PulseRecord[] = [...(Array.isArray(reference) ? reference : [reference])]
        .sort((a, b) => a.id.localeCompare(b.id));
    const referenceIds = new Set(references.map(pulse => pulse.id));
    const rawMatches: Array<Omit<SimilarityMatch, 'matchOrder'>> = [];
    let incomparableCount = 0;

    for (const candidate of candidates) {
        if (referenceIds.has(candidate.id)) continue;
        let eligibleReferenceCount = 0;
        let closest: Omit<SimilarityMatch, 'matchOrder'> | undefined;
        for (const source of references) {
            if (cityScope === 'same' && candidate.datasetId !== source.datasetId) continue;
            if (cityScope === 'other' && candidate.datasetId === source.datasetId) continue;
            eligibleReferenceCount += 1;
            const result = computePulseDistance(source, candidate);
            if (result && (!closest || result.distance < closest.distance)) {
                closest = { pulse: candidate, referenceId: source.id, ...result };
            }
        }
        if (closest) rawMatches.push(closest);
        else if (eligibleReferenceCount > 0) incomparableCount += 1;
    }

    rawMatches.sort((a, b) => {
        if (a.distance !== b.distance) return a.distance - b.distance;
        return a.pulse.id.localeCompare(b.pulse.id);
    });

    const matches: SimilarityMatch[] = rawMatches.map((entry, idx) => ({
        ...entry,
        matchOrder: idx + 1,
    }));

    const comparedResolutions = matches.length > 0 ? matches[0].comparedResolutions : [];
    const comparedBinCount = matches.length > 0 ? matches[0].comparedBinCount : 0;

    return {
        references,
        matches,
        incomparableCount,
        comparedResolutions,
        comparedBinCount,
    };
}

export function formatComparisonScope(resolutions: readonly PulseResolution[]): string {
    if (resolutions.length === 0) return 'No common complete resolutions';
    return resolutions
        .map((res) => `${RESOLUTION_LABELS[res]} (${RESOLUTION_BIN_COUNT[res]})`)
        .join(' + ');
}

export interface SimilarityCollectionResult {
    collection: FeatureCollection<null>;
    lookup: IndexLookup;
}

/**
 * Builds the feature collection for the similarity scatterplot:
 * Euclidean distance on x, assigned map reference ID on y.
 */
export function buildSimilarityCollection(
    result: SimilaritySearchResult,
): SimilarityCollectionResult {
    const points = [
        ...result.matches.map(match => ({ ...match, isReference: false })),
        ...result.references.map(pulse => ({
            pulse, distance: 0, matchOrder: 0, referenceId: pulse.id, isReference: true,
        })),
    ];
    const lookup = new IndexLookup(points.map(point => point.pulse.id));
    const collection: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: points.map((match, index) => ({
            type: 'Feature',
            id: index,
            geometry: null,
            properties: {
                pulseId: match.pulse.id,
                name: match.pulse.name,
                distance: Number(match.distance.toFixed(4)),
                matchOrder: match.matchOrder,
                referenceId: match.referenceId,
                isReference: match.isReference,
                datasetId: match.pulse.datasetId,
                dataset: match.pulse.datasetId === 'nyc' ? 'NYC' : 'SF',
            },
        })),
    };

    return { collection, lookup };
}
