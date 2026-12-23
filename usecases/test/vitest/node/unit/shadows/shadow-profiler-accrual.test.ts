import { describe, expect, it, vi } from 'vitest';
import { accumulateShadows } from '../../../../fixtures/shadows/reference-accrual';
import { computeInstantShadows } from '../../../../../src/shadows/src/compute-raycast';
import type { ShadowVector } from '../../../../../src/shadows/src/geometry';

vi.mock('../../../../../src/shadows/src/compute-raycast', () => ({ computeInstantShadows: vi.fn() }));
const receivers: ShadowVector[] = [[0, 0, 0], [0, 0, 20]];
const direction: ShadowVector = [1, 0, 1];

describe('shadow accumulation', () => {
    it('counts gross and longest continuous duration separately at ground and elevated receivers', async () => {
        vi.mocked(computeInstantShadows).mockReset();
        for (const statuses of [['shadow', 'sunlit'], ['sunlit', 'shadow'], ['shadow', 'shadow']] as const) {
            vi.mocked(computeInstantShadows).mockResolvedValueOnce(statuses.map(status => status === 'shadow'
                ? { status, sourceId: 'building' } : { status }));
        }
        const result = await accumulateShadows(receivers, [], [[direction, direction, direction]], 1);
        expect(result.grossMinutes).toEqual([2, 2]);
        expect(result.continuousMinutes).toEqual([1, 2]);
        expect(result.validMinutes).toBe(3);
    });

    it('averages gross by days and does not join consecutive runs across separate days or night', async () => {
        vi.mocked(computeInstantShadows).mockReset();
        for (const status of ['shadow', 'no-daylight', 'shadow', 'shadow']) {
            vi.mocked(computeInstantShadows).mockResolvedValueOnce(receivers.map(() => status === 'shadow'
                ? { status, sourceId: 'building' } : { status: 'no-daylight' }));
        }
        const result = await accumulateShadows(receivers, [], [[direction, direction], [direction, direction]], 15);
        expect(result.grossMinutes).toEqual([22.5, 22.5]);
        expect(result.continuousMinutes).toEqual([30, 30]);
        expect(result.validMinutes).toBe(45);
    });

    it('counts a surface facing away from the sun as shadow even without an occluder', async () => {
        vi.mocked(computeInstantShadows).mockReset().mockResolvedValue([{ status: 'sunlit' }, { status: 'sunlit' }]);
        const result = await accumulateShadows(receivers, [], [[direction]], 10, [[-1, 0, 0], [1, 0, 0]]);
        expect(result.grossMinutes).toEqual([10, 0]);
        expect(result.continuousMinutes).toEqual([10, 0]);
        await expect(accumulateShadows(receivers, [], [[direction]], 1, [[1, 0, 0]])).rejects.toThrow(/normal/i);
    });

    it('rejects empty, inconsistent or nonpositive sampling windows', async () => {
        await expect(accumulateShadows(receivers, [], [], 1)).rejects.toThrow(/day/i);
        await expect(accumulateShadows(receivers, [], [[direction], []], 1)).rejects.toThrow(/day/i);
        await expect(accumulateShadows(receivers, [], [[direction]], 0)).rejects.toThrow(/sample/i);
        vi.mocked(computeInstantShadows).mockResolvedValueOnce([{ status: 'sunlit' }]);
        await expect(accumulateShadows(receivers, [], [[direction]], 1)).rejects.toThrow(/receiver/i);
    });
});
