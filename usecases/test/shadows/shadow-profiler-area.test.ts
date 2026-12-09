import { describe, expect, it, vi } from 'vitest';
import { computeAreaShadows, AREA_GRID_SIZE } from '../../src/shadows/engine/area';
import { computeDepthShadows } from '../../src/shadows/engine/depth';
import { PREVIEW_BOUNDS, buildPreviewGrid } from '../../src/shadows/engine/preview';
import type { ShadowTriangle } from '../../src/shadows/engine/reference';

vi.mock('../../src/shadows/engine/depth', () => ({ computeDepthShadows: vi.fn() }));

describe('loaded-area GPU shadows', () => {
    it('uses every supplied building as both caster and surface receiver and returns a georeferenced grid', async () => {
        const bounds = PREVIEW_BOUNDS;
        const grid = buildPreviewGrid([450000, 4636000], bounds, AREA_GRID_SIZE);
        const [x, y] = grid.receivers[0];
        const triangles: ShadowTriangle[] = [
            { sourceId: 'first', vertices: [[x, y, 5], [x + 2, y, 5], [x, y + 2, 5]] },
            { sourceId: 'distant', vertices: [[x + 5000, y, 5], [x + 5002, y, 5], [x + 5000, y + 2, 5]] },
        ];
        vi.mocked(computeDepthShadows).mockImplementation(async points => points.map((_, i) => i === 0 ? 'shadow' : 'sunlit'));
        const result = await computeAreaShadows([450000, 4636000], triangles, bounds, '2024-06-21T18:00:00Z', 1, 1);
        expect(result.raster.bbox).toEqual(bounds);
        expect(result.raster.features[0].properties?.rasterResX).toBe(AREA_GRID_SIZE);
        expect(result.raster.features[0].properties?.gross[0]).toBe(60);
        expect(result.buildings.map(building => building.sourceId)).toEqual(['first', 'distant']);
        expect(vi.mocked(computeDepthShadows).mock.calls.at(-1)?.[2]).toEqual(triangles);
        expect(vi.mocked(computeDepthShadows).mock.calls.at(-1)?.[0]).toHaveLength(grid.receivers.length + 2);
    });

    it('supports longer periods and can cancel between GPU samples', async () => {
        const controller = new AbortController();
        const progress = vi.fn((completed: number) => { if (completed === 2) controller.abort(); });
        vi.mocked(computeDepthShadows).mockImplementation(async points => points.map(() => 'sunlit'));
        await expect(computeAreaShadows([450000, 4636000], [], PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 8, 30,
            { signal: controller.signal, onProgress: progress })).rejects.toMatchObject({ name: 'AbortError' });
        expect(progress).toHaveBeenLastCalledWith(2, 960);
        await expect(computeAreaShadows([0, 0], [], PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 25, 1)).rejects.toThrow(/hours/i);
        await expect(computeAreaShadows([0, 0], [], PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 1, 367)).rejects.toThrow(/days/i);
    });

    it('computes an instantaneous area-weighted surface result and rejects nighttime', async () => {
        const [x, y] = buildPreviewGrid([450000, 4636000], PREVIEW_BOUNDS, 1).receivers[0];
        const roof: ShadowTriangle = { sourceId: 'roof', vertices: [[x, y, 5], [x + 2, y, 5], [x, y + 2, 5]] };
        vi.mocked(computeDepthShadows).mockImplementation(async points => points.map(() => 'shadow'));
        const result = await computeAreaShadows([450000, 4636000], [roof], PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 0, 1);
        expect(result.raster.features[0].properties?.gross[0]).toBe(1);
        expect(result.buildings[0].grossMinutes).toBe(1);
        await expect(computeAreaShadows([0, 0], [roof], PREVIEW_BOUNDS, '2024-06-21T06:00:00Z', 0, 1)).rejects.toThrow(/daylight/i);
    });
});
