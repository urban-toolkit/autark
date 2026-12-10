import { describe, expect, it } from 'vitest';
import {
    accumulateSourceAttribution,
    accumulateSourceAttributionAsync,
    computeMarginalRemovalImpact,
    traceRaySources,
} from '../../src/shadows/engine/attribution';
import type { ShadowTriangle, ShadowVector } from '../../src/shadows/engine/reference';

/** Helper to create a vertical rectangular wall perpendicular to the X axis at `x = posX`. */
function verticalWall(sourceId: string, posX: number, y0: number, y1: number, height: number): ShadowTriangle[] {
    return [
        { sourceId, vertices: [[posX, y0, 0], [posX, y1, 0], [posX, y1, height]] },
        { sourceId, vertices: [[posX, y0, 0], [posX, y1, height], [posX, y0, height]] },
    ];
}

describe('Shadow Profiler reference source attribution (Task 5)', () => {
    // Sun in the east at 45 degrees elevation: a wall of height H at x=posX casts a shadow of length H westward.
    const eastSun45: ShadowVector = [Math.SQRT1_2, 0, Math.SQRT1_2];

    it('credits an outside-ROI caster and matches union area for a single occluder', () => {
        // Wall at x = 20, height = 20 casts shadow over x in [0, 20].
        // ROI receivers are at x = 5 and x = 15 (both shaded) and x = -5 (sunlit).
        const triangles = verticalWall('tower-A', 20, -10, 10, 20);
        const receivers: ShadowVector[] = [[5, 0, 0], [15, 0, 0], [-5, 0, 0]];
        const result = accumulateSourceAttribution(receivers, triangles, [[eastSun45]], 1, 100, { rule: 'overlap' });

        expect(result.unionShadowedAreaM2).toBeCloseTo(200, 6);
        expect(result.sumAttributedAreaM2).toBeCloseTo(200, 6);
        expect(result.contributions).toHaveLength(1);
        expect(result.contributions[0].sourceId).toBe('tower-A');
        expect(result.contributions[0].weightedAreaM2).toBeCloseTo(200, 6);
        expect(result.contributions[0].shareOfUnion).toBeCloseTo(1, 6);
    });

    it('matches exact attribution with the accelerated interactive path', async () => {
        const triangles = verticalWall('tower-A', 20, -10, 10, 20);
        const receivers: ShadowVector[] = [[5, 0, 0], [15, 0, 0], [-5, 0, 0]];
        const directions = [[eastSun45, eastSun45]];
        const exact = accumulateSourceAttribution(receivers, triangles, directions, 30, 100, { rule: 'overlap' });
        const accelerated = await accumulateSourceAttributionAsync(receivers, triangles, directions, 30, 100, {
            rule: 'overlap', clusterToleranceDegrees: 0,
        });

        expect(accelerated.unionShadowedAreaM2).toBeCloseTo(exact.unionShadowedAreaM2, 6);
        expect(accelerated.contributions).toEqual(exact.contributions);
    });

    it('confirms non-additive overlap attribution and keeps it distinct from marginal removal impact', () => {
        // Two walls aligned along the sun ray:
        // - 'near-wall' at x = 10, height = 10 casts shadow over x in [0, 10].
        // - 'tall-wall' at x = 20, height = 20 casts shadow over x in [0, 20] (completely overlaps near-wall's shadow).
        const triangles = [
            ...verticalWall('near-wall', 10, -10, 10, 10),
            ...verticalWall('tall-wall', 20, -10, 10, 20),
        ];
        // Receiver 0 at x = 5 is occluded by BOTH walls; receiver 1 at x = 15 is occluded ONLY by tall-wall.
        const receivers: ShadowVector[] = [[5, 0, 0], [15, 0, 0]];

        const hit0 = traceRaySources(receivers[0], eastSun45, triangles);
        expect(hit0.status).toBe('shadow');
        if (hit0.status === 'shadow') {
            expect(hit0.nearestSourceId).toBe('near-wall');
            expect(hit0.sources).toEqual(['near-wall', 'tall-wall']);
        }

        // Overlap rule: tall-wall gets 200 m², near-wall gets 100 m² -> sum (300 m²) > union (200 m²).
        const overlap = accumulateSourceAttribution(receivers, triangles, [[eastSun45]], 1, 100, { rule: 'overlap' });
        expect(overlap.unionShadowedAreaM2).toBeCloseTo(200, 6);
        expect(overlap.sumAttributedAreaM2).toBeCloseTo(300, 6);
        expect(overlap.sumAttributedAreaM2).toBeGreaterThan(overlap.unionShadowedAreaM2);
        expect(overlap.contributions.map((c) => [c.sourceId, c.weightedAreaM2])).toEqual([
            ['tall-wall', 200],
            ['near-wall', 100],
        ]);

        // Nearest rule partitions the union additively: near-wall gets 100 m², tall-wall gets 100 m² -> sum = 200 m².
        const nearest = accumulateSourceAttribution(receivers, triangles, [[eastSun45]], 1, 100, { rule: 'nearest' });
        expect(nearest.unionShadowedAreaM2).toBeCloseTo(200, 6);
        expect(nearest.sumAttributedAreaM2).toBeCloseTo(200, 6);

        // Marginal removal impact is distinct from overlap attribution:
        // Removing 'near-wall' reduces union shadow by 0 m² (tall-wall still covers x = 5),
        // whereas removing 'tall-wall' reduces union shadow by 100 m² (only x = 15 becomes sunlit).
        const marginalNear = computeMarginalRemovalImpact(receivers, triangles, 'near-wall', [[eastSun45]], 1, 100);
        expect(marginalNear.marginalAreaM2).toBeCloseTo(0, 6);
        expect(marginalNear.marginalAreaM2).not.toBeCloseTo(overlap.contributions[1].weightedAreaM2, 1);

        const marginalTall = computeMarginalRemovalImpact(receivers, triangles, 'tall-wall', [[eastSun45]], 1, 100);
        expect(marginalTall.withAreaM2).toBeCloseTo(200, 6);
        expect(marginalTall.withoutAreaM2).toBeCloseTo(100, 6);
        expect(marginalTall.marginalAreaM2).toBeCloseTo(100, 6);
    });

    it('accumulates time-weighted areas across multiple samples and ignores below-horizon steps', () => {
        const triangles = verticalWall('tower-A', 20, -10, 10, 20);
        const receivers: ShadowVector[] = [[5, 0, 0]];
        const nightSun: ShadowVector = [0, 1, -0.2];
        // 2 samples of 30 min (60 min window): 1 daytime shadow + 1 nighttime -> 30 / 60 = 0.5 of 100 m² = 50 m².
        const result = accumulateSourceAttribution(receivers, triangles, [[eastSun45, nightSun]], 30, 100, { rule: 'overlap' });
        expect(result.validMinutes).toBe(30);
        expect(result.windowMinutes).toBe(60);
        expect(result.unionShadowedAreaM2).toBeCloseTo(50, 6);
        expect(result.contributions[0].weightedAreaM2).toBeCloseTo(50, 6);
        expect(result.contributions[0].meanMinutes).toBeCloseTo(30, 6);
    });
});
