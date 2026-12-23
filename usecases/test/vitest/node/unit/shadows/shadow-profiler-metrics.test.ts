import { describe, expect, it } from 'vitest';
import {
    buildDisplayBand,
    buildRoiMask,
    computeMonthlyScores,
    computeRoiMetrics,
    DEFAULT_MONTHLY_WEIGHTS,
    monthlySamplesToCollection,
} from '../../../../../src/shadows/src/metrics';
import { buildDailySampleInstants, localWallTimeToUtc } from '../../../../../src/shadows/src/solar';
import { MANHATTAN_SHADOW_CRS, MANHATTAN_TIME_ZONE } from '../../../../../src/shadows/src/data';
import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';

describe('Shadow Profiler IANA timezone & DST scheduling', () => {
    it('resolves EST and EDT local wall-clock times accurately in America/New_York', () => {
        expect(localWallTimeToUtc('2024-01-15T12:00', MANHATTAN_TIME_ZONE).toISOString()).toBe('2024-01-15T17:00:00.000Z');
        expect(localWallTimeToUtc('2024-06-21T12:00', MANHATTAN_TIME_ZONE).toISOString()).toBe('2024-06-21T16:00:00.000Z');
    });

    it('preserves the same local start clock across a spring-forward DST boundary', () => {
        // 2024-03-10 is US spring-forward: 08:00 local is 13:00Z on Mar 9, 12:00Z on Mar 10 and Mar 11.
        const days = buildDailySampleInstants('2024-03-09T08:00', 1, 3, 60, MANHATTAN_TIME_ZONE);
        expect(days).toHaveLength(3);
        expect(days[0][0]).toBe('2024-03-09T13:30:00.000Z');
        expect(days[1][0]).toBe('2024-03-10T12:30:00.000Z');
        expect(days[2][0]).toBe('2024-03-11T12:30:00.000Z');
    });

    it('keeps explicit UTC offset timestamps on exact UTC stepping for backward compatibility', () => {
        const days = buildDailySampleInstants('2024-06-21T18:00:00Z', 1, 2, 30, MANHATTAN_TIME_ZONE);
        expect(days[0]).toEqual(['2024-06-21T18:15:00.000Z', '2024-06-21T18:45:00.000Z']);
        expect(days[1]).toEqual(['2024-06-22T18:15:00.000Z', '2024-06-22T18:45:00.000Z']);
    });
});

describe('Shadow Profiler ROI metrics, display cutoff invariance, and monthly scores', () => {
    it('computes hand-verified instant and accrual ROI metrics while keeping no-data distinct from zero', () => {
        const mask = { mask: new Uint8Array([1, 1, 1, 0]), cellAreaM2: 100, insideCount: 3 };

        // Instant: 1 shadowed, 1 sunlit (0), 1 no-data (NaN), 1 outside ROI (ignored).
        const instant = computeRoiMetrics([1, 0, Number.NaN, 1], mask, 'instant', 1);
        expect(instant.validCells).toBe(2);
        expect(instant.noDataCells).toBe(1);
        expect(instant.totalAreaM2).toBe(200);
        expect(instant.shadowedAreaM2).toBe(100);
        expect(instant.shadowFraction).toBeCloseTo(0.5, 6);

        // Gross accrual over a 120-min window: cells have 60 min (0.5) and 120 min (1.0), plus 1 NaN.
        const gross = computeRoiMetrics([60, 120, Number.NaN, 120], mask, 'gross', 120);
        expect(gross.validCells).toBe(2);
        expect(gross.noDataCells).toBe(1);
        expect(gross.totalAreaM2).toBe(200);
        expect(gross.shadowedAreaM2).toBeCloseTo(150, 6);
        expect(gross.meanValue).toBeCloseTo(90, 6);
        expect(gross.maxValue).toBe(120);
    });

    it('masks only cells inside a WGS84 ROI polygon and computes positive metric cell area', () => {
        const toWs = createCoordinateTransform('EPSG:4326', DEFAULT_WORKSPACE_CRS);
        const [w, s] = toWs([-74.01, 40.71]);
        const [e, n] = toWs([-74.00, 40.72]);
        const bounds: [number, number, number, number] = [w, s, e, n];
        // Half-box polygon covering the southern half of the grid.
        const southernHalf: [number, number][] = [
            [-74.01, 40.71],
            [-74.00, 40.71],
            [-74.00, 40.715],
            [-74.01, 40.715],
            [-74.01, 40.71],
        ];
        const roiMask = buildRoiMask(bounds, 10, southernHalf, DEFAULT_WORKSPACE_CRS, MANHATTAN_SHADOW_CRS);
        expect(roiMask.insideCount).toBe(50);
        expect(roiMask.cellAreaM2).toBeGreaterThan(0);
    });

    it('keeps underlying ROI metrics invariant when display cutoff changes', () => {
        const raw = new Float32Array([0, 30, 60, 120]);
        const mask = { mask: new Uint8Array([1, 1, 1, 1]), cellAreaM2: 50, insideCount: 4 };
        const before = computeRoiMetrics(raw, mask, 'gross', 120);

        const display = buildDisplayBand(raw, mask, 45, 90);
        expect(Number.isNaN(display[0])).toBe(true);
        expect(Number.isNaN(display[1])).toBe(true);
        expect(display[2]).toBe(60);
        expect(display[3]).toBe(90);

        // Raw array and metrics are completely untouched by display cutoff.
        const after = computeRoiMetrics(raw, mask, 'gross', 120);
        expect(after).toEqual(before);
    });

    it('computes signed monthly shadow scores and converts them to an AutkPlot collection', () => {
        const areas = Array.from({ length: 12 }, () => 10_000); // 1 ha every month
        const { samples, totalScore } = computeMonthlyScores(areas, DEFAULT_MONTHLY_WEIGHTS);
        expect(samples).toHaveLength(12);
        // Sum of DEFAULT_MONTHLY_WEIGHTS = -1 -1 -0.5 + 0 + 0.5 + 1 + 1 + 1 + 0.5 + 0 - 0.5 - 1 = 0
        expect(totalScore).toBeCloseTo(0, 6);
        const fc = monthlySamplesToCollection(samples);
        expect(fc.features).toHaveLength(12);
        expect(fc.features[5].properties?.month).toBe('Jun');
        expect(fc.features[5].properties?.scoreHa).toBe(1);
        expect(fc.features[0].properties?.scoreHa).toBe(-1);
    });
});
