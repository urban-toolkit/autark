import { describe, expect, it } from 'vitest';
import { computeDepthShadows } from '../../../../fixtures/shadows/reference-depth';
import type { ShadowTriangle } from '../../../../../src/shadows/src/geometry';

const triangle: ShadowTriangle = { sourceId: 'building', vertices: [[0, 0, 0], [1, 0, 0], [0, 0, 1]] };

describe('directional depth-map validation', () => {
    it('returns nighttime and empty-scene results without a GPU', async () => {
        expect(await computeDepthShadows([[0, 0, 0]], [0, 0, -1], [triangle])).toEqual(['no-daylight']);
        expect(await computeDepthShadows([[0, 0, 0]], [0, 0, 1], [])).toEqual(['sunlit']);
        expect(await computeDepthShadows([], [0, 0, 1], [triangle])).toEqual([]);
    });

    it('rejects invalid inputs before requesting a device', async () => {
        await expect(computeDepthShadows([[0, 0, 0]], [0, 0, 0], [triangle])).rejects.toThrow(/sun direction/i);
        await expect(computeDepthShadows([[0, NaN, 0]], [0, 0, 1], [triangle])).rejects.toThrow(/coordinates/i);
        await expect(computeDepthShadows([[0, 0, 0]], [0, 0, 1], [triangle], { resolution: 2 })).rejects.toThrow(/resolution/i);
        await expect(computeDepthShadows([[0, 0, 0]], [0, 0, 1], [triangle], { biasMeters: -1 })).rejects.toThrow(/bias/i);
    });
});
