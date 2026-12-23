import { describe, expect, it, vi } from 'vitest';
import { computeBuildingAccrual } from '../../../../fixtures/shadows/reference-accrual';
import { computeInstantShadows } from '../../../../../src/shadows/src/compute-raycast';

vi.mock('../../../../../src/shadows/src/compute-raycast', () => ({ computeInstantShadows: vi.fn() }));

describe('building surface shadow accumulation', () => {
    it('aggregates triangle samples by surface area for every building', async () => {
        // Two roof triangles with areas 2 and 1; the third belongs to another building.
        const triangles = [
            { sourceId: 'a', vertices: [[0, 0, 1], [2, 0, 1], [0, 2, 1]] },
            { sourceId: 'a', vertices: [[3, 0, 1], [5, 0, 1], [3, 1, 1]] },
            { sourceId: 'b', vertices: [[6, 0, 1], [8, 0, 1], [6, 1, 1]] },
        ] as const;
        vi.mocked(computeInstantShadows).mockResolvedValueOnce([
            { status: 'shadow', sourceId: 'caster' }, { status: 'sunlit' }, { status: 'shadow', sourceId: 'caster' },
        ]);
        const result = await computeBuildingAccrual(triangles, [[[0, 0, 1]]], 15);
        expect(result).toEqual([
            { sourceId: 'a', area: 3, grossMinutes: 10, continuousMinutes: 10 },
            { sourceId: 'b', area: 1, grossMinutes: 15, continuousMinutes: 15 },
        ]);
        expect(vi.mocked(computeInstantShadows).mock.calls.at(-1)?.[2]).toBe(triangles);
    });
});
