import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import { describe, expect, it } from 'vitest';
import {
    buildDirectionGraph,
    DirectionShadowCache,
    evaluateDirectionGraph,
    stitchDayRunSegments,
    stitchTwoSegments,
} from '../../../../../src/shadows/src/compute-temporal';
import { gridSunDirection } from '../../../../../src/shadows/src/grid';
import { type ShadowTriangle, type ShadowVector } from '../../../../../src/shadows/src/geometry';
import { buildDailySampleInstants } from '../../../../../src/shadows/src/solar';
import { MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS, MANHATTAN_TIME_ZONE } from '../../../../../src/shadows/src/data';

describe('Shadow Profiler sun-direction graph & run stitching (Task 10)', () => {
    it('stitches adjacent prefix/longest/suffix run segments and breaks on nighttime nulls', () => {
        const a = { prefix: 15, longest: 15, suffix: 15, allShadow: true };
        const b = { prefix: 15, longest: 15, suffix: 0, allShadow: false };
        const ab = stitchTwoSegments(a, b);
        expect(ab).toEqual({ prefix: 30, longest: 30, suffix: 0, allShadow: false });

        // Nighttime (null) must never bridge adjacent runs.
        const maxDay = stitchDayRunSegments([a, b, null, a, a]);
        expect(maxDay).toBe(30);
    });

    it('significantly compresses 30-day and 365-day Manhattan solar schedules at 5° clustering', () => {
        const makeDirections = (days: number) =>
            buildDailySampleInstants('2024-06-01T08:00', 8, days, 30, MANHATTAN_TIME_ZONE)
                .map((day) => day.map((iso) => gridSunDirection(iso, MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS)));

        const g30 = buildDirectionGraph(makeDirections(30), 5);
        expect(g30.totalDaylightSamples).toBe(30 * 16);
        expect(g30.compressionRatio).toBeGreaterThan(10);

        const g365 = buildDirectionGraph(makeDirections(365), 5);
        expect(g365.totalDaylightSamples).toBe(365 * 16);
        expect(g365.compressionRatio).toBeGreaterThan(20);
        expect(g365.edgeMultiplicity.size).toBeGreaterThan(0);
    });

    it('matches exact per-sample gross and continuous shadow on a 30-day box scene within tight tolerance', async () => {
        // Simple box wall at x = 20, height = 25, evaluated across 30 summer days (8h/day, 15-min steps).
        const triangles: ShadowTriangle[] = [
            { sourceId: 'box', vertices: [[20, -15, 0], [20, 15, 0], [20, 15, 25]] },
            { sourceId: 'box', vertices: [[20, -15, 0], [20, 15, 25], [20, -15, 25]] },
        ];
        const receivers: ShadowVector[] = [
            [0, 0, 0], [5, 0, 0], [10, 0, 0], [15, 0, 0], [25, 0, 0], [30, 0, 0],
        ];
        const dailyDirections = buildDailySampleInstants('2024-06-01T08:00', 8, 30, 15, MANHATTAN_TIME_ZONE)
            .map((day) => day.map((iso) => gridSunDirection(iso, MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS)));

        const evalDir = async (sun: ShadowVector): Promise<Uint8Array> => {
            const out = new Uint8Array(receivers.length);
            for (let i = 0; i < receivers.length; i++) {
                out[i] = traceInstantShadow(receivers[i], sun, triangles).status === 'shadow' ? 1 : 0;
            }
            return out;
        };

        const exactGraph = buildDirectionGraph(dailyDirections, 0);
        const exact = await evaluateDirectionGraph(receivers.length, exactGraph, 15, evalDir);

        const clusteredGraph = buildDirectionGraph(dailyDirections, 2);
        const clustered = await evaluateDirectionGraph(receivers.length, clusteredGraph, 15, evalDir);

        expect(clustered.evaluatedNodes).toBeLessThan(exact.evaluatedNodes / 5);
        expect(clustered.validMinutes).toBe(exact.validMinutes);
        for (let i = 0; i < receivers.length; i++) {
            expect(Math.abs(clustered.grossMinutes[i] - exact.grossMinutes[i])).toBeLessThanOrEqual(15);
            expect(Math.abs(clustered.continuousMinutes[i] - exact.continuousMinutes[i])).toBeLessThanOrEqual(30);
        }
    });

    it('enforces bounded LRU cache eviction and isolates different scene revisions', async () => {
        const cache = new DirectionShadowCache(2);
        const d1: ShadowVector = [0.5, 0.5, 0.7071];
        const d2: ShadowVector = [-0.5, 0.5, 0.7071];
        const d3: ShadowVector = [0, 0.7071, 0.7071];

        const k1 = cache.makeKey('rev0', d1);
        const k2 = cache.makeKey('rev0', d2);
        const k3 = cache.makeKey('rev0', d3);
        const k1Rev1 = cache.makeKey('rev1', d1);

        cache.set(k1, new Uint8Array([1]));
        cache.set(k2, new Uint8Array([0]));
        // Touch k1 so k2 becomes least-recently-used.
        expect(cache.get(k1)?.[0]).toBe(1);
        cache.set(k3, new Uint8Array([1]));

        expect(cache.size).toBe(2);
        expect(cache.get(k2)).toBeUndefined();
        expect(cache.get(k1)?.[0]).toBe(1);
        expect(cache.get(k3)?.[0]).toBe(1);
        // Different scene revision never collides with rev0.
        expect(cache.get(k1Rev1)).toBeUndefined();

        // Second evaluation on the same sceneKey hits cache 100%.
        const graph = buildDirectionGraph([[d1, d3]], 0);
        let calls = 0;
        const res = await evaluateDirectionGraph(1, graph, 15, async () => {
            calls++;
            return new Uint8Array([1]);
        }, { cache, sceneKey: 'rev0' });
        expect(calls).toBe(0);
        expect(res.cacheHits).toBe(2);
    });
});
