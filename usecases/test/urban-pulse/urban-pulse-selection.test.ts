import { FeatureIndex, reserveAutkIds } from '@urban-toolkit/autk-core';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasRegisteredPlot, registeredPlot } from '@urban-toolkit/autk-plot';
import { parseManifest, parsePulseDataset, pulsesToFeatureCollection } from '../../src/urban-pulse/data';
import type { PulseRecord } from '../../src/urban-pulse/data';
import {
    buildRankCollection,
    computeResolutionRank,
    PulseIndex,
    replaceDatasetSelection,
} from '../../src/urban-pulse/selection';
import {
    BEAT_PLOT_DEFINITION,
    buildBeatCollection,
    visibleBeatPulses,
    ensureBeatPlotRegistered,
    URBAN_PULSE_BEAT_PLOT_TYPE,
} from '../../src/urban-pulse/beat-plot';

const FIXTURES_DIR = path.resolve(__dirname, '../fixtures/urban-pulse');

function loadFixtures() {
    const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8')));
    const nyc = parsePulseDataset(manifest.datasets[0], JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'nyc-features.json'), 'utf8')));
    const sf = parsePulseDataset(manifest.datasets[1], JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'sf-features.json'), 'utf8')));
    return { manifest, nyc, sf };
}

describe('Urban Pulse linked selection and rank projection', () => {
    it('keeps selection identity stable across duplicate numeric indices, reordered rows, and resolution switches', () => {
        reserveAutkIds(100);
        const { nyc, sf } = loadFixtures();
        const pulses = [nyc[0], sf[0]];
        const index = new PulseIndex(pulses);
        const map = new FeatureIndex(pulsesToFeatureCollection(pulses));
        const selected = map.idsAt([0]);
        const labels = new Map([['nyc', 'NYC'], ['sf', 'SF']]);
        const rank = (rows: PulseRecord[]) => new FeatureIndex(buildRankCollection(rows, 'hour', labels));
        expect(rank([...pulses].reverse()).positionsOf(selected)).toEqual([1]);
        expect(rank([sf[0]]).positionsOf(selected)).toEqual([]);
        const saved = index.pulseIds(selected);
        expect(saved).toEqual(['nyc:1']);
        const fresh = loadFixtures();
        const reopened = [fresh.sf[0], fresh.nyc[0]];
        const restored = new PulseIndex(reopened).sessionIds(saved);
        expect(restored).not.toEqual(selected);
        expect(rank(reopened).positionsOf(restored)).toEqual([1]);
        expect(() => new PulseIndex([...pulses, fresh.nyc[0]])).toThrow(/duplicate/i);
        expect([...replaceDatasetSelection(new Set(saved), 'sf', index.pulseIds(map.idsAt([1])))]).toEqual(['nyc:1', 'sf:1']);
    });

    it('derives per-resolution rank as the L2 norm of the three rank components', () => {
        const { nyc } = loadFixtures();
        const pulse = nyc[0];
        const [bs, bm, bf] = pulse.rankByResolution.hour!;
        expect(computeResolutionRank(pulse, 'hour')).toBeCloseTo(Math.hypot(bs, bm, bf), 6);

        // Falls back to computing from beats when rankByResolution is omitted.
        const withoutPrecomputed: PulseRecord = { ...pulse, rankByResolution: {} };
        expect(computeResolutionRank(withoutPrecomputed, 'hour')).toBeCloseTo(Math.hypot(bs, bm, bf), 2);
    });

    it('starts empty, shows selected pulses only, and ANDs time filters', () => {
        const { nyc, sf } = loadFixtures();
        const all = [...nyc, ...sf];
        expect(visibleBeatPulses(all, new Set(), 'hour', new Map())).toEqual([]);
        const chosen = new Set([nyc[0].id, sf[0].id]);
        expect(visibleBeatPulses(all, chosen, 'hour', new Map()).map(pulse => pulse.id).sort()).toEqual([...chosen].sort());
        const pulses = all.map((pulse, index) => ({ ...pulse, beats: { hour: {
            fn: new Array(24).fill(0.5), maxTime: new Array(24).fill(1),
            sigMaxTime: Array.from({ length: 24 }, (_, bin) => Number(index === 0 || bin === 0)),
        } } }));
        expect(visibleBeatPulses(pulses, new Set(all.map(pulse => pulse.id)), 'hour', new Map([[0, 'sig']]))).toHaveLength(all.length);
        expect(visibleBeatPulses(pulses, new Set(all.map(pulse => pulse.id)), 'hour', new Map([[0, 'sig'], [1, 'sig']])).map(pulse => pulse.id)).toEqual([all[0].id]);
        expect(visibleBeatPulses(pulses, new Set([all[1].id]), 'hour', new Map([[1, 'sig']]))).toEqual([]);
        expect(visibleBeatPulses(pulses, new Set(), 'month', new Map([[0, 'none']]))).toEqual([]);
    });

    it('switches between the actual function, significant and maxima sequences', () => {
        const { nyc } = loadFixtures();
        for (const beatType of ['function', 'significant', 'maxima'] as const) {
            const result = buildBeatCollection([nyc[0]], 'hour', 0, { beatType, searchReferenceIds: new Set([nyc[0].id]) });
            const expected = beatType === 'function' ? nyc[0].beats.hour!.fn : beatType === 'significant' ? nyc[0].beats.hour!.sigMaxTime : nyc[0].beats.hour!.maxTime;
            expect(result.rowsMeta.map(row => row.value)).toEqual(expected);
            expect(result.collection.features.every(feature => feature.properties?.isReference)).toBe(true);
        }
    });

    it('registers the beat viewer cleanly and encodes all three beat states plus missing data', () => {
        ensureBeatPlotRegistered();
        expect(hasRegisteredPlot(URBAN_PULSE_BEAT_PLOT_TYPE)).toBe(true);
        expect(registeredPlot(URBAN_PULSE_BEAT_PLOT_TYPE)).toBe(BEAT_PLOT_DEFINITION);

        const { nyc, sf } = loadFixtures();
        const missingMonthPulse: PulseRecord = {
            ...sf[0],
            beats: { hour: sf[0].beats.hour, dayOfWeek: sf[0].beats.dayOfWeek },
        };

        const { collection, rowsMeta, hasRawValues } = buildBeatCollection([nyc[0], missingMonthPulse], 'month', 5, {
            useRawValues: false,
            searchReferenceIds: new Set([nyc[0].id]),
        });

        expect(hasRawValues).toBe(true);
        expect(collection.features).toHaveLength(24);
        expect(rowsMeta.some((r) => r.beatState === 'sig')).toBe(true);
        expect(rowsMeta.some((r) => r.beatState === 'max')).toBe(true);
        expect(rowsMeta.some((r) => r.beatState === 'missing')).toBe(true);
    });
});
