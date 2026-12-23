import type { FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import {
    applyScenarioEdits,
    buildDiffDisplayBand,
    computeScenarioDiffMetrics,
    computeSignedDelta,
} from '../../../../../src/shadows/src/scenario';
import type { RoiMask } from '../../../../../src/shadows/src/metrics';

function makeBaseline(): FeatureCollection {
    return {
        type: 'FeatureCollection',
        features: [
            {
                type: 'Feature',
                id: 'bldg-1',
                properties: { building_id: 'bldg-1', height: 40, min_height: 0 },
                geometry: {
                    type: 'Polygon',
                    coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
                },
            },
            {
                type: 'Feature',
                id: 'bldg-2',
                properties: { building_id: 'bldg-2', height: 80, min_height: 0 },
                geometry: {
                    type: 'Polygon',
                    coordinates: [[[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]]],
                },
            },
        ],
    };
}

describe('Shadow Profiler scenario editing and signed diff (Task 6)', () => {
    const mask: RoiMask = { mask: new Uint8Array([1, 1, 1, 1]), cellAreaM2: 100, insideCount: 4 };

    it('keeps baseline immutable and produces zero difference for a no-op scenario', () => {
        const baseline = makeBaseline();
        const proposed = applyScenarioEdits(baseline, []);
        expect(proposed.features).toHaveLength(2);
        expect(proposed.features).not.toBe(baseline.features);

        const baseVals = new Float32Array([0, 30, 60, 120]);
        const { delta, metrics } = computeScenarioDiffMetrics(baseVals, baseVals, mask, 'gross', 120);
        expect([...delta]).toEqual([0, 0, 0, 0]);
        expect(metrics.netAreaDeltaM2).toBe(0);
        expect(metrics.addedAreaM2).toBe(0);
        expect(metrics.removedAreaM2).toBe(0);
        expect(metrics.affectedOver30MinM2).toBe(0);
    });

    it('applies vacant-lot addition, demolition, and replacement without mutating baseline', () => {
        const baseline = makeBaseline();
        const proposed = applyScenarioEdits(baseline, [
            { kind: 'demolish', sourceId: 'bldg-1' },
            { kind: 'replace', sourceId: 'bldg-2', heightMeters: 150 },
            {
                kind: 'add',
                sourceId: 'tower-new',
                footprint: [[-74.005, 40.712], [-74.004, 40.712], [-74.004, 40.713], [-74.005, 40.713]],
                heightMeters: 220,
            },
        ]);

        // Baseline must remain untouched.
        expect(baseline.features).toHaveLength(2);
        expect(baseline.features[1].properties?.height).toBe(80);

        // Proposed has bldg-2 replaced (150 m) + tower-new added (220 m), bldg-1 demolished.
        expect(proposed.features.map((f) => f.properties?.building_id)).toEqual(['bldg-2', 'tower-new']);
        expect(proposed.features[0].properties?.height).toBe(150);
        expect(proposed.features[1].properties?.height).toBe(220);
        expect(proposed.features[1].properties?.scenarioAdded).toBe(true);
    });

    it('requires the replacement footprint to intersect the cleared building at ground level', () => {
        const baseline = makeBaseline();
        const replace = (x: number) => applyScenarioEdits(baseline, [{
            kind: 'redevelop', sourceId: 'bldg-1', heightMeters: 60,
            footprint: [[x, 2], [x + 4, 2], [x + 4, 6], [x, 6], [x, 2]],
        }], 'EPSG:4326');
        expect(() => replace(20)).toThrow(/overlaps/);
        expect(() => replace(10)).toThrow(/overlaps/);
        const proposed = replace(8);
        expect(proposed.features).toHaveLength(2);
        expect(proposed.features[1].properties).toMatchObject({ building_id: 'bldg-1', height: 60 });
        expect(proposed.features[1].geometry).not.toEqual(baseline.features[0].geometry);
        expect(baseline.features[0].properties?.height).toBe(40);
    });

    it('computes signed addition/removal metrics and >30m / >60m affected areas accurately', () => {
        // Cell 0: unchanged (overlapping caster still covers it, 60 -> 60)
        // Cell 1: added +45 min (15 -> 60) -> over 30m threshold
        // Cell 2: added +90 min (0 -> 90) -> over 30m and 60m thresholds
        // Cell 3: removed -60 min (60 -> 0)
        const baseVals = new Float32Array([60, 15, 0, 60]);
        const propVals = new Float32Array([60, 60, 90, 0]);
        const { delta, metrics } = computeScenarioDiffMetrics(baseVals, propVals, mask, 'gross', 120);

        expect([...delta]).toEqual([0, 45, 90, -60]);
        expect(metrics.maxAdded).toBe(90);
        expect(metrics.maxRemoved).toBe(60);
        // Added weighted: (45/120 + 90/120) * 100 = 112.5 m²; Removed weighted: (60/120) * 100 = 50 m²
        expect(metrics.addedAreaM2).toBeCloseTo(112.5, 6);
        expect(metrics.removedAreaM2).toBeCloseTo(50, 6);
        expect(metrics.netAreaDeltaM2).toBeCloseTo(62.5, 6);
        expect(metrics.affectedOver30MinM2).toBe(200);
        expect(metrics.affectedOver60MinM2).toBe(100);
    });

    it.each(['gross', 'continuous'] as const)('uses strict thresholds and paired valid ROI cells for %s', mode => {
        const roi = { mask: new Uint8Array([1, 1, 1, 1, 1, 0]), cellAreaM2: 10, insideCount: 5 };
        const base = new Float32Array([1, 1, 1, 1, NaN, 0]);
        const proposed = new Float32Array([31, 32, 61, 62, 100, 110]);
        const { delta, metrics } = computeScenarioDiffMetrics(base, proposed, roi, mode, 120);
        expect(metrics.affectedOver30MinM2).toBe(30);
        expect(metrics.affectedOver60MinM2).toBe(10);
        for (const side of [metrics.baseline, metrics.proposed]) {
            expect(side).toMatchObject({ validCells: 4, noDataCells: 1, totalAreaM2: 40 });
        }
        expect(metrics.netAreaDeltaM2).toBeCloseTo(metrics.addedAreaM2 - metrics.removedAreaM2);
        expect(metrics.maxAdded).toBe(61);
        expect([...buildDiffDisplayBand(delta, roi, 60)]).toEqual([0, 0, 60, 61, NaN, NaN]);
        expect([...delta]).toEqual([30, 31, 60, 61, NaN, 110]);
        expect(computeScenarioDiffMetrics(base, proposed, roi, mode, 120).metrics).toEqual(metrics);
    });

    it('supports independent positive and negative visual display thresholds without mutating delta', () => {
        const delta = computeSignedDelta([60, 15, 0, 60], [60, 40, 90, 20]);
        // delta = [0, +25, +90, -40]
        const display = buildDiffDisplayBand(delta, mask, 30, 50);
        expect([...display]).toEqual([0, 0, 90, 0]);
        expect([...delta]).toEqual([0, 25, 90, -40]);
    });

    it('rejects invalid coordinates, footprints, or non-positive heights', () => {
        const baseline = makeBaseline();
        expect(() => applyScenarioEdits(baseline, [{ kind: 'replace', sourceId: 'bldg-1', heightMeters: 0 }]))
            .toThrow(/height/i);
        expect(() => applyScenarioEdits(baseline, [{
            kind: 'add',
            sourceId: 'bad-lot',
            footprint: [[-74, 40], [-74, 41]],
            heightMeters: 50,
        }])).toThrow(/at least 3/i);
        expect(() => applyScenarioEdits(baseline, [{
            kind: 'add',
            sourceId: 'bad-coord',
            footprint: [[-200, 40], [-74, 40], [-74, 41]],
            heightMeters: 50,
        }])).toThrow(/Invalid WGS84/i);
    });
});
