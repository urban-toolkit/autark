import { computeChicagoAccrualPreview, computeChicagoPreview } from '../../../../fixtures/shadows/reference-preview';
import { describe, expect, it, vi } from 'vitest';
import { buildPreviewGrid, gridSunDirection, PREVIEW_BOUNDS, PREVIEW_SIZE } from '../../../../../src/shadows/src/grid';
import { accumulateShadows } from '../../../../fixtures/shadows/reference-accrual';
import { computeInstantShadows } from '../../../../../src/shadows/src/compute-raycast';

vi.mock(import('../../../../../src/shadows/src/compute-raycast'), async original => ({
    ...await original(),
    computeInstantShadows: vi.fn(),
}));
vi.mock('../../../../fixtures/shadows/reference-accrual', () => ({ accumulateShadows: vi.fn() }));

describe('Chicago instantaneous shadow preview', () => {
    it('samples the map grid from south to north with metric local coordinates', () => {
        const grid = buildPreviewGrid([450000, 4636000]);
        expect(grid.receivers).toHaveLength(PREVIEW_SIZE ** 2);
        expect(grid.bbox).toEqual(PREVIEW_BOUNDS);
        const first = grid.receivers[0];
        const east = grid.receivers[1];
        const north = grid.receivers[PREVIEW_SIZE];
        expect(east[0]).toBeGreaterThan(first[0]);
        expect(north[1]).toBeGreaterThan(first[1]);
        expect(first[2]).toBe(0);
    });

    it('converts GPU results to a fixed south-first raster and excludes distant casters', async () => {
        const receivers = buildPreviewGrid([450000, 4636000]).receivers;
        const [x, y] = receivers[0];
        const triangle = { sourceId: 'near', vertices: [[x, y, 0], [x + 1, y, 0], [x, y, 5]] } as const;
        const distant = { sourceId: 'far', vertices: [[x + 5000, y, 0], [x + 5001, y, 0], [x + 5000, y, 5]] } as const;
        vi.mocked(computeInstantShadows).mockResolvedValue(receivers.map((_, index) => index === 0
            ? { status: 'shadow', sourceId: 'near' } : { status: 'sunlit' }));
        const raster = await computeChicagoPreview([450000, 4636000], [triangle, distant], '2024-06-21T18:00:00Z');
        expect(raster.bbox).toEqual(PREVIEW_BOUNDS);
        expect(raster.features[0].properties?.band_1[0]).toBe(1);
        expect(raster.features[0].properties?.band_1[1]).toBe(0);
        expect(vi.mocked(computeInstantShadows).mock.calls.at(-1)?.[2]).toEqual([triangle]);
        await expect(computeChicagoPreview([450000, 4636000], [triangle], '2024-06-21T06:00:00Z'))
            .rejects.toThrow(/below the horizon/i);
    });

    it('computes an accumulation grid and area-weighted results for buildings in the preview', async () => {
        const receivers = buildPreviewGrid([450000, 4636000]).receivers;
        const [x, y] = receivers[Math.floor(receivers.length / 2)];
        const roof = { sourceId: 'near', vertices: [[x + 10, y, 5], [x + 12, y, 5], [x + 10, y + 2, 5]] } as const;
        const far = { sourceId: 'far', vertices: [[x + 5000, y, 5], [x + 5002, y, 5], [x + 5000, y + 2, 5]] } as const;
        vi.mocked(accumulateShadows).mockImplementation(async points => ({
            grossMinutes: points.map((_, index) => index < PREVIEW_SIZE ** 2 ? 30 : 45),
            continuousMinutes: points.map((_, index) => index < PREVIEW_SIZE ** 2 ? 15 : 20), validMinutes: 60,
        }));
        const result = await computeChicagoAccrualPreview([450000, 4636000], [roof, far], '2024-06-21T18:00:00Z', 1);
        expect(result.raster.bbox).toEqual(PREVIEW_BOUNDS);
        expect(result.raster.features[0].properties?.gross[0]).toBe(30);
        expect(result.raster.features[0].properties?.continuous[0]).toBe(15);
        expect(result.buildings).toEqual([{ sourceId: 'near', area: 2, grossMinutes: 45, continuousMinutes: 20 }]);
        expect(vi.mocked(accumulateShadows).mock.calls.at(-1)?.[2][0]).toHaveLength(4);
        await expect(computeChicagoAccrualPreview([0, 0], [], '2024-06-21T18:00:00Z', 0)).rejects.toThrow(/hours/i);
    });

    it('samples the same UTC window on consecutive days and validates the day count', async () => {
        vi.mocked(accumulateShadows).mockImplementation(async points => ({
            grossMinutes: points.map(() => 30), continuousMinutes: points.map(() => 45), validMinutes: 180,
        }));
        await computeChicagoAccrualPreview([450000, 4636000], [], '2024-06-21T18:00:00Z', 1, 3);
        const days = vi.mocked(accumulateShadows).mock.calls.at(-1)?.[2];
        expect(days).toHaveLength(3);
        expect(days?.map(day => day.length)).toEqual([4, 4, 4]);
        expect(days?.[0][0]).toEqual(gridSunDirection('2024-06-21T18:07:30.000Z'));
        expect(days?.[1][0]).toEqual(gridSunDirection('2024-06-22T18:07:30.000Z'));
        expect(days?.[2][3]).toEqual(gridSunDirection('2024-06-23T18:52:30.000Z'));
        for (const invalid of [0, 8, 1.5, NaN]) {
            await expect(computeChicagoAccrualPreview([0, 0], [], '2024-06-21T18:00:00Z', 1, invalid)).rejects.toThrow(/days/i);
        }
    });

    it('converts true-north sun azimuth to the UTM grid without changing elevation', () => {
        const direction = gridSunDirection('2024-06-21T18:00:00Z');
        expect(Math.hypot(...direction)).toBeCloseTo(1, 8);
        expect(direction[2]).toBeGreaterThan(0.85);
        expect(direction[1]).toBeLessThan(0);
        expect(gridSunDirection('2024-06-21T06:00:00Z')[2]).toBeLessThan(0);
    });
});
