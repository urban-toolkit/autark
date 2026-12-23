import { describe, expect, it, vi } from 'vitest';
import { computeAreaShadows, AREA_GRID_SIZE } from '../../../../../src/shadows/src/compute-shadow';
import { ComputeRender, type DirectionalInput, type PreparedScene } from '@urban-toolkit/autk-compute';
import { AnalysisScenes } from '../../../../../src/shadows/src/compute-scene';
import { PREVIEW_BOUNDS, buildPreviewGrid } from '../../../../../src/shadows/src/grid';
import type { ShadowTriangle } from '../../../../../src/shadows/src/geometry';

const prepare = vi.spyOn(ComputeRender.prototype, 'prepare');
function mockOcclusion(shadow: (index: number) => boolean) {
    const dispose = vi.fn(async () => {});
    prepare.mockClear().mockImplementation(async (input: DirectionalInput) => {
        const count = (input.receivers as Float32Array).length / 3;
        return {
            run: async ({ sampling }) => ({
                masks:
                    sampling.type === 'directions'
                        ? sampling.directions.map(() => Uint8Array.from({ length: count }, (_, i) => Number(shadow(i))))
                        : [],
            }),
            dispose,
        } as PreparedScene;
    });
    return dispose;
}

describe('loaded-area GPU shadows', () => {
    it('uses every supplied building as both caster and surface receiver and returns a georeferenced grid', async () => {
        const bounds = PREVIEW_BOUNDS;
        const grid = buildPreviewGrid([450000, 4636000], bounds, AREA_GRID_SIZE);
        const [x, y] = grid.receivers[0];
        const triangles: ShadowTriangle[] = [
            {
                sourceId: 'first',
                vertices: [
                    [x, y, 5],
                    [x + 2, y, 5],
                    [x, y + 2, 5],
                ],
            },
            {
                sourceId: 'distant',
                vertices: [
                    [x + 5000, y, 5],
                    [x + 5002, y, 5],
                    [x + 5000, y + 2, 5],
                ],
            },
        ];
        mockOcclusion((i) => i === 0);
        const result = await computeAreaShadows([450000, 4636000], triangles, bounds, '2024-06-21T18:00:00Z', 1, 1);
        expect(result.raster.bbox).toEqual(bounds);
        expect(result.raster.features[0].properties?.rasterResX).toBe(AREA_GRID_SIZE);
        expect(result.raster.features[0].properties?.gross[0]).toBe(60);
        expect(result.buildings.map((building) => building.sourceId)).toEqual(['first', 'distant']);
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(prepare.mock.calls[0][0].mesh!.positions).toHaveLength(triangles.length * 9);
        expect(prepare.mock.calls[0][0].receivers).toHaveLength(3 * (grid.receivers.length + 2));
    });

    it('supports longer periods and can cancel between GPU samples', async () => {
        const controller = new AbortController();
        const progress = vi.fn((completed: number) => {
            if (completed === 2) controller.abort();
        });
        mockOcclusion(() => false);
        await expect(
            computeAreaShadows([450000, 4636000], [], PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 8, 30, {
                signal: controller.signal,
                onProgress: progress,
            }),
        ).rejects.toMatchObject({ name: 'AbortError' });
        // Progress counts unique daylight directions rather than nighttime samples.
        expect(progress).toHaveBeenLastCalledWith(2, expect.any(Number));
        await expect(computeAreaShadows([0, 0], [], PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 25, 1)).rejects.toThrow(
            /hours/i,
        );
        await expect(computeAreaShadows([0, 0], [], PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 1, 367)).rejects.toThrow(
            /days/i,
        );
    });

    it('computes an instantaneous area-weighted surface result and rejects nighttime', async () => {
        const [x, y] = buildPreviewGrid([450000, 4636000], PREVIEW_BOUNDS, 1).receivers[0];
        const roof: ShadowTriangle = {
            sourceId: 'roof',
            vertices: [
                [x, y, 5],
                [x + 2, y, 5],
                [x, y + 2, 5],
            ],
        };
        mockOcclusion(() => true);
        const result = await computeAreaShadows(
            [450000, 4636000],
            [roof],
            PREVIEW_BOUNDS,
            '2024-06-21T18:00:00Z',
            0,
            1,
        );
        expect(result.raster.features[0].properties?.gross[0]).toBe(1);
        expect(result.buildings[0].grossMinutes).toBe(1);
        await expect(computeAreaShadows([0, 0], [roof], PREVIEW_BOUNDS, '2024-06-21T06:00:00Z', 0, 1)).rejects.toThrow(
            /daylight/i,
        );
    });
    it('reuses the scene across dates and releases it on grid changes or shutdown', async () => {
        const dispose = mockOcclusion(() => true);
        const scenes = new AnalysisScenes();
        const triangles: ShadowTriangle[] = [];
        for (const [day, gridSize] of [
            [21, 4],
            [22, 4],
            [22, 8],
        ]) {
            await computeAreaShadows([450000, 4636000], triangles, PREVIEW_BOUNDS, `2024-06-${day}T18:00:00Z`, 0, 1, {
                gridSize,
                scenes,
            });
        }
        expect(prepare).toHaveBeenCalledTimes(2);
        scenes.clear();
        await vi.waitFor(() => expect(dispose).toHaveBeenCalledTimes(2));
    });
});
