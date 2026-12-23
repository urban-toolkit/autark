import { allocateFeatureId } from '@urban-toolkit/autk-core';
import { PulseIndex } from '../../../../../src/pulse/selection';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseManifest, parsePulseDataset } from '../../../../../src/pulse/data';
import { UrbanPulseApp } from '../../../../../src/pulse/app';
import type { SimilaritySearchResult } from '../../../../../src/pulse/similarity';
import type { PulseRecord } from '../../../../../src/pulse/data';
import {
    buildSimilarityCollection,
    computePulseDistance,
    formatComparisonScope,
    searchSimilarPulses,
} from '../../../../../src/pulse/similarity';

const FIXTURES_DIR = path.resolve(__dirname, '../../../../fixtures/pulse');

function makePulse(
    id: string,
    dayBeats?: { fn: number[]; maxTime: number[]; sigMaxTime: number[] },
): PulseRecord {
    const [datasetId, sourceId] = id.split(':');
    return {
        autkId: allocateFeatureId(),
        id,
        datasetId,
        sourceId,
        name: id,
        lonLat: [-73.98, 40.75],
        overallRank: 1,
        rankByResolution: {},
        beats: dayBeats ? { dayOfWeek: dayBeats } : {},
    };
}

describe('Urban Pulse single-reference similarity search', () => {
    it('computes hand-calculated Euclidean distance over aligned maxTime, sigMaxTime, and normalized fn', () => {
        const ref = makePulse('nyc:ref', {
            fn: [1, 0.5, 0, 0, 0, 0, 0],
            maxTime: [1, 1, 0, 0, 0, 0, 0],
            sigMaxTime: [1, 0, 0, 0, 0, 0, 0],
        });
        const cand = makePulse('sf:cand', {
            fn: [0.5, 0.5, 0, 0, 0, 0, 0],
            maxTime: [1, 0, 0, 0, 0, 0, 0],
            sigMaxTime: [0, 0, 0, 0, 0, 0, 0],
        });

        // Bin 0: dFn=0.5 (0.25), dMax=0 (0), dSig=1 (1)
        // Bin 1: dFn=0 (0), dMax=1 (1), dSig=0 (0)
        // Total sumSq = 2.25 => sqrt(2.25) = 1.5
        const result = computePulseDistance(ref, cand);
        expect(result).not.toBeNull();
        expect(result!.distance).toBeCloseTo(1.5, 8);
        expect(result!.comparedResolutions).toEqual(['dayOfWeek']);
        expect(result!.comparedBinCount).toBe(7);
    });

    it('breaks ties deterministically by stable dataset-qualified pulse ID', () => {
        const ref = makePulse('nyc:1', {
            fn: [1, 0, 0, 0, 0, 0, 0],
            maxTime: [1, 0, 0, 0, 0, 0, 0],
            sigMaxTime: [1, 0, 0, 0, 0, 0, 0],
        });
        const sameBeats = {
            fn: [0.5, 0, 0, 0, 0, 0, 0],
            maxTime: [1, 0, 0, 0, 0, 0, 0],
            sigMaxTime: [1, 0, 0, 0, 0, 0, 0],
        };
        const candB = makePulse('sf:b', sameBeats);
        const candA = makePulse('sf:a', sameBeats);

        const search = searchSimilarPulses(ref, [candB, candA]);
        expect(search.matches.map((m) => m.pulse.id)).toEqual(['sf:a', 'sf:b']);
        expect(search.matches.map((m) => m.matchOrder)).toEqual([1, 2]);
    });

    it('searches both cities from the app, excluding only the reference itself', () => {
        const beats = {
            fn: new Array(7).fill(0.5),
            maxTime: new Array(7).fill(1),
            sigMaxTime: new Array(7).fill(0),
        };
        const reference = makePulse('nyc:ref', beats);
        const local = makePulse('nyc:local', beats);
        const otherCity = makePulse('sf:match', beats);
        const app = Object.create(UrbanPulseApp.prototype) as UrbanPulseApp;
        Object.assign(app, {
            searchReferenceIds: new Set([reference.id]),
            pulseIndex: new PulseIndex([reference, local, otherCity]),
            views: [{ pulses: [reference, local] }, { pulses: [otherCity] }],
        });
        const result = (app as unknown as { computeCurrentSimilarity(): SimilaritySearchResult }).computeCurrentSimilarity();
        expect(result.matches.map(match => match.pulse.id)).toEqual(['nyc:local', 'sf:match']);
        expect(result.incomparableCount).toBe(0);
        const collection = buildSimilarityCollection(result);
        expect(collection.features.map(feature => feature.properties?.dataset)).toEqual(['NYC', 'SF', 'NYC']);
        expect(collection.features.at(-1)?.properties).toMatchObject({ pulseId: reference.id, referenceId: reference.id, distance: 0, isReference: true });
        expect(collection.features[2]).toMatchObject({ autkId: reference.autkId });
        expect(collection.features[0]).toMatchObject({ autkId: local.autkId });
    });

    it('assigns each candidate to its closest map reference with stable tie-breaking', () => {
        const beats = (value: number) => ({ fn: new Array(7).fill(value), maxTime: new Array(7).fill(1), sigMaxTime: new Array(7).fill(0) });
        const a = makePulse('nyc:a', beats(0));
        const b = makePulse('sf:b', beats(1));
        const nearA = makePulse('sf:c', beats(0.1));
        const nearB = makePulse('nyc:d', beats(0.9));
        const tie = makePulse('nyc:e', beats(0.5));
        const result = searchSimilarPulses([b, a], [a, b, nearA, nearB, tie]);
        expect(result.references.map(pulse => pulse.id)).toEqual(['nyc:a', 'sf:b']);
        expect(result.matches).toHaveLength(3);
        expect(result.matches.find(match => match.pulse.id === nearA.id)?.referenceId).toBe(a.id);
        expect(result.matches.find(match => match.pulse.id === nearB.id)?.referenceId).toBe(b.id);
        expect(result.matches.find(match => match.pulse.id === tie.id)?.referenceId).toBe(a.id);
        const collection = buildSimilarityCollection(result);
        expect(collection.features.every(feature => typeof feature.properties?.referenceId === 'string')).toBe(true);
        const sources = collection.features.filter(feature => feature.properties?.isReference);
        expect(sources.map(feature => feature.properties?.pulseId)).toEqual([a.id, b.id]);
        expect(sources.every(feature => feature.properties?.distance === 0)).toBe(true);
    });

    it('filters candidate matches by city scope (both, same, other) without inflating incomparableCount', () => {
        const beats = (value: number) => ({ fn: new Array(7).fill(value), maxTime: new Array(7).fill(1), sigMaxTime: new Array(7).fill(0) });
        const nycRef = makePulse('nyc:ref', beats(0));
        const sfRef = makePulse('sf:ref', beats(1));
        const nycCand = makePulse('nyc:c1', beats(0.9));
        const sfCand = makePulse('sf:c1', beats(0.1));
        const all = [nycRef, sfRef, nycCand, sfCand];

        // Single reference (NYC)
        expect(searchSimilarPulses(nycRef, all, 'both').matches.map(m => m.pulse.id)).toEqual(['sf:c1', 'nyc:c1', 'sf:ref']);
        const singleSame = searchSimilarPulses(nycRef, all, 'same');
        expect(singleSame.matches.map(m => m.pulse.id)).toEqual(['nyc:c1']);
        expect(singleSame.incomparableCount).toBe(0);
        const singleOther = searchSimilarPulses(nycRef, all, 'other');
        expect(singleOther.matches.map(m => m.pulse.id)).toEqual(['sf:c1', 'sf:ref']);
        expect(singleOther.incomparableCount).toBe(0);

        // Multi-city references (NYC + SF)
        const multiSame = searchSimilarPulses([nycRef, sfRef], all, 'same');
        expect(multiSame.matches.find(m => m.pulse.id === nycCand.id)?.referenceId).toBe(nycRef.id);
        expect(multiSame.matches.find(m => m.pulse.id === sfCand.id)?.referenceId).toBe(sfRef.id);
        const multiOther = searchSimilarPulses([nycRef, sfRef], all, 'other');
        expect(multiOther.matches.find(m => m.pulse.id === nycCand.id)?.referenceId).toBe(sfRef.id);
        expect(multiOther.matches.find(m => m.pulse.id === sfCand.id)?.referenceId).toBe(nycRef.id);
    });

    it('keeps reference selection out of Similarity Search and gives its plot an unsplit host', () => {
        const html = fs.readFileSync(path.resolve(__dirname, '../../../../../src/pulse/main.html'), 'utf8');
        expect(html).not.toContain('referencePulseSelect');
        expect(html).not.toContain('similarityMatchesList');
        expect(html).not.toContain('similarity-grid');
        expect(html).toContain('id="similarityPlotHost" class="plot-host"');
    });

    it('excludes candidates with no common complete resolution instead of returning distance zero', () => {
        const ref = makePulse('nyc:1', {
            fn: [1, 0, 0, 0, 0, 0, 0],
            maxTime: [1, 0, 0, 0, 0, 0, 0],
            sigMaxTime: [1, 0, 0, 0, 0, 0, 0],
        });
        const incompatible: PulseRecord = {
            ...makePulse('sf:only-month'),
            beats: {
                month: {
                    fn: new Array(12).fill(0.5),
                    maxTime: new Array(12).fill(0),
                    sigMaxTime: new Array(12).fill(0),
                },
            },
        };

        expect(computePulseDistance(ref, incompatible)).toBeNull();
        const search = searchSimilarPulses(ref, [incompatible]);
        expect(search.matches).toEqual([]);
        expect(search.incomparableCount).toBe(1);
        expect(formatComparisonScope(search.comparedResolutions)).toMatch(/No common complete resolutions/);
    });

    it('finds matching rhythm profiles across the NYC and SF synthetic fixtures', () => {
        const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8')));
        const nyc = parsePulseDataset(manifest.datasets[0], JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'nyc-features.json'), 'utf8')));
        const sf = parsePulseDataset(manifest.datasets[1], JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'sf-features.json'), 'utf8')));

        // NYC Times Square (touristHub) should match SF Fisherman's Wharf (touristHub) first.
        const timesSquare = nyc.find((p) => p.name === 'Times Square')!;
        const touristSearch = searchSimilarPulses(timesSquare, sf);
        expect(touristSearch.comparedResolutions).toEqual(['hour', 'dayOfWeek', 'month']);
        expect(touristSearch.matches[0].pulse.name).toBe('Fisherman\'s Wharf');

        // NYC Central Park South (parkCulture) should match SF Golden Gate Park East (parkCulture) first.
        const centralPark = nyc.find((p) => p.name === 'Central Park South')!;
        const parkSearch = searchSimilarPulses(centralPark, sf);
        expect(parkSearch.matches[0].pulse.name).toBe('Golden Gate Park East');

        const collection = buildSimilarityCollection(parkSearch);
        expect(collection.features).toHaveLength(sf.length + 1);
        expect(collection.features[0]).toMatchObject({ autkId: parkSearch.matches[0].pulse.autkId });
    });
});
