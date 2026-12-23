import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import { describe, expect, it } from 'vitest';
import { selectShadowCasters } from '../../../../../src/shadows/src/compute-raycast';
import type { ShadowTriangle, ShadowVector } from '../../../../../src/shadows/src/geometry';

const receiver: ShadowVector = [0, 0, 0];
const longCaster: ShadowTriangle = { sourceId: 'distant', vertices: [[2000, -10, 250], [2000, 10, 250], [2000, 0, 350]] };
const northCaster: ShadowTriangle = { sourceId: 'north', vertices: [[-10, 2000, 250], [10, 2000, 250], [0, 2000, 350]] };
const opposite: ShadowTriangle = { sourceId: 'opposite', vertices: [[-2000, -10, 250], [-2000, 10, 250], [-2000, 0, 350]] };

describe('sun-aware shadow caster selection', () => {
    it('keeps a real caster farther than 1 km and excludes one on the wrong side', () => {
        const sun: ShadowVector = [1, 0, 0.15];
        expect(traceInstantShadow(receiver, sun, [longCaster])).toEqual({ status: 'shadow', sourceId: 'distant' });
        const selected = selectShadowCasters([longCaster, opposite, northCaster], [receiver], [sun]);
        expect(selected).toEqual([longCaster]);
        expect(traceInstantShadow(receiver, sun, selected)).toEqual(traceInstantShadow(receiver, sun, [longCaster, opposite, northCaster]));
    });

    it('retains the union of casters across time, including elevated receivers', () => {
        const selected = selectShadowCasters([longCaster, northCaster, opposite], [[0, 0, 15]], [[1, 0, 0.15], [0, 1, 0.15]]);
        expect(selected).toEqual([longCaster, northCaster]);
    });

    it('preserves CPU ray results across multiple sun directions and receiver heights', () => {
        let state = 42;
        const random = () => { state = (1664525 * state + 1013904223) >>> 0; return state / 2 ** 32; };
        const triangles: ShadowTriangle[] = Array.from({ length: 250 }, (_, i) => {
            const x = random() * 4000 - 2000; const y = random() * 4000 - 2000; const z = random() * 400;
            return { sourceId: String(i), vertices: [[x, y, z], [x + 100, y, z], [x, y + 100, z + 100]] };
        });
        const receivers: ShadowVector[] = Array.from({ length: 30 }, () => [random() * 300 - 150, random() * 300 - 150, random() * 100]);
        const directions: ShadowVector[] = [[1, 0, 0.1], [-1, 0.4, 0.3], [0, -1, 0.2], [0.5, 1, 1]];
        const selected = selectShadowCasters(triangles, receivers, directions);
        expect(selected.length).toBeLessThan(triangles.length);
        for (const point of receivers) for (const sun of directions) {
            expect(traceInstantShadow(point, sun, selected)).toEqual(traceInstantShadow(point, sun, triangles));
        }
    });

    it('returns no casters at night and accounts for receivers below ground', () => {
        expect(selectShadowCasters([longCaster], [receiver], [[1, 0, -1]])).toEqual([]);
        expect(selectShadowCasters([longCaster], [[0, 0, -1]], [[1, 0, 0.15]])).toEqual([longCaster]);
    });
});
