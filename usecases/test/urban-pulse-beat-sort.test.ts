import { describe, expect, it } from 'vitest';
import { sortBeatPulses } from '../src/urban-pulse/beat-plot';
import type { PulseRecord } from '../src/urban-pulse/data';
import type { SimilaritySearchResult } from '../src/urban-pulse/similarity';

function makePulse(id: string, datasetId: 'nyc' | 'sf', overallRank: number): PulseRecord {
    return {
        id,
        datasetId,
        sourceId: id,
        name: id,
        lonLat: [0, 0],
        overallRank,
        rankByResolution: {},
        beats: {
            hour: { fn: Array(24).fill(0), maxTime: Array(24).fill(0), sigMaxTime: Array(24).fill(0) },
        },
    };
}

describe('sortBeatPulses', () => {
    const nycRef = makePulse('nyc:ref', 'nyc', 1);
    const sfRef = makePulse('sf:ref', 'sf', 2);
    const nycNear = makePulse('nyc:near', 'nyc', 3);
    const nycFar = makePulse('nyc:far', 'nyc', 9);
    const sfClose = makePulse('sf:close', 'sf', 4);
    const sfMid = makePulse('sf:mid', 'sf', 5);
    const unmatched = makePulse('nyc:unmatched', 'nyc', 10);

    it('falls back to overallRank descending when rank mode or no similarity result is active', () => {
        const pulses = [nycRef, nycNear, nycFar];
        expect(sortBeatPulses(pulses, 'rank').map(p => p.id)).toEqual(['nyc:far', 'nyc:near', 'nyc:ref']);
        expect(sortBeatPulses(pulses, 'similarity').map(p => p.id)).toEqual(['nyc:far', 'nyc:near', 'nyc:ref']);
        expect(sortBeatPulses(pulses, 'same-city').map(p => p.id)).toEqual(['nyc:far', 'nyc:near', 'nyc:ref']);
        expect(sortBeatPulses(pulses, 'other-city').map(p => p.id)).toEqual(['nyc:far', 'nyc:near', 'nyc:ref']);
    });

    it('sorts single-reference results by similarity, same-city → similarity, and other-city → similarity', () => {
        const similarity: SimilaritySearchResult = {
            references: [nycRef],
            matches: [
                { pulse: sfClose, distance: 0.1, matchOrder: 1, referenceId: nycRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
                { pulse: nycNear, distance: 0.2, matchOrder: 2, referenceId: nycRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
                { pulse: sfMid, distance: 0.4, matchOrder: 3, referenceId: nycRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
                { pulse: nycFar, distance: 0.5, matchOrder: 4, referenceId: nycRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
            ],
            incomparableCount: 1,
            comparedResolutions: ['hour'],
            comparedBinCount: 24,
        };
        const input = [unmatched, nycFar, sfMid, nycNear, sfClose, nycRef];

        expect(sortBeatPulses(input, 'similarity', similarity).map(p => p.id)).toEqual([
            'nyc:ref', 'sf:close', 'nyc:near', 'sf:mid', 'nyc:far', 'nyc:unmatched',
        ]);
        expect(sortBeatPulses(input, 'same-city', similarity).map(p => p.id)).toEqual([
            'nyc:ref', 'nyc:near', 'nyc:far', 'sf:close', 'sf:mid', 'nyc:unmatched',
        ]);
        expect(sortBeatPulses(input, 'other-city', similarity).map(p => p.id)).toEqual([
            'nyc:ref', 'sf:close', 'sf:mid', 'nyc:near', 'nyc:far', 'nyc:unmatched',
        ]);
    });

    it('groups multi-reference results by reference element first before city and distance', () => {
        const similarity: SimilaritySearchResult = {
            references: [nycRef, sfRef],
            matches: [
                // Matches assigned to sfRef have smaller distances than some assigned to nycRef,
                // verifying that reference grouping takes precedence.
                { pulse: nycNear, distance: 0.05, matchOrder: 1, referenceId: sfRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
                { pulse: sfMid, distance: 0.15, matchOrder: 2, referenceId: sfRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
                { pulse: sfClose, distance: 0.25, matchOrder: 3, referenceId: nycRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
                { pulse: nycFar, distance: 0.35, matchOrder: 4, referenceId: nycRef.id, comparedResolutions: ['hour'], comparedBinCount: 24 },
            ],
            incomparableCount: 1,
            comparedResolutions: ['hour'],
            comparedBinCount: 24,
        };
        const input = [unmatched, sfMid, nycNear, nycFar, sfClose, sfRef, nycRef];

        expect(sortBeatPulses(input, 'similarity', similarity).map(p => p.id)).toEqual([
            'nyc:ref', 'sf:close', 'nyc:far',
            'sf:ref', 'nyc:near', 'sf:mid',
            'nyc:unmatched',
        ]);
        expect(sortBeatPulses(input, 'same-city', similarity).map(p => p.id)).toEqual([
            'nyc:ref', 'nyc:far', 'sf:close',
            'sf:ref', 'sf:mid', 'nyc:near',
            'nyc:unmatched',
        ]);
        expect(sortBeatPulses(input, 'other-city', similarity).map(p => p.id)).toEqual([
            'nyc:ref', 'sf:close', 'nyc:far',
            'sf:ref', 'nyc:near', 'sf:mid',
            'nyc:unmatched',
        ]);
    });
});
