import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import { describe, expect, it } from 'vitest';
import type { ShadowTriangle } from '../../../../../src/shadows/src/geometry';

// A 10 m tall, closed box, x=0..2 and y=0..2, in a local metric frame.
const box: ShadowTriangle[] = [
    { sourceId: 'box', vertices: [[0, 0, 0], [0, 2, 0], [0, 2, 10]] },
    { sourceId: 'box', vertices: [[0, 0, 0], [0, 2, 10], [0, 0, 10]] },
    { sourceId: 'box', vertices: [[2, 0, 0], [2, 2, 10], [2, 2, 0]] },
    { sourceId: 'box', vertices: [[2, 0, 0], [2, 0, 10], [2, 2, 10]] },
    { sourceId: 'box', vertices: [[0, 0, 10], [0, 2, 10], [2, 2, 10]] },
    { sourceId: 'box', vertices: [[0, 0, 10], [2, 2, 10], [2, 0, 10]] },
];

describe('Shadow Profiler instantaneous CPU reference', () => {
    it('traces toward the sun and matches the analytic 10 m shadow length at 45 degrees', () => {
        const sun: [number, number, number] = [1, 0, 1];
        expect(traceInstantShadow([-9, 1, 0], sun, box)).toEqual({ status: 'shadow', sourceId: 'box' });
        expect(traceInstantShadow([-11, 1, 0], sun, box)).toEqual({ status: 'sunlit' });
        expect(traceInstantShadow([3, 1, 0], sun, box)).toEqual({ status: 'sunlit' });
        expect(traceInstantShadow([-5, 3, 0], sun, box)).toEqual({ status: 'sunlit' });
    });

    it('finds the nearest occluder independently of triangle order', () => {
        const far = box.map(triangle => ({ ...triangle, sourceId: 'far',
            vertices: triangle.vertices.map(([x, y, z]) => [x + 4, y, z]) as ShadowTriangle['vertices'] }));
        expect(traceInstantShadow([-1, 1, 0], [1, 0, 0.1], [...far, ...box]))
            .toEqual({ status: 'shadow', sourceId: 'box' });
    });

    it('includes a caster outside the receiver region and resolves equal-distance sources deterministically', () => {
        // The receiver is outside the box; restricting casters to the receiver region would miss it.
        const coincident = box.map(triangle => ({ ...triangle, sourceId: 'another' }));
        expect(traceInstantShadow([-9, 1, 0], [1, 0, 1], [...box, ...coincident]))
            .toEqual({ status: 'shadow', sourceId: 'another' });
        expect(traceInstantShadow([-9, 1, 0], [1, 0, 1], [...coincident, ...box]))
            .toEqual({ status: 'shadow', sourceId: 'another' });
    });

    it('does not invent daylight at or below the horizon', () => {
        expect(traceInstantShadow([-1, 1, 0], [1, 0, 0], box)).toEqual({ status: 'no-daylight' });
        expect(traceInstantShadow([-1, 1, 0], [1, 0, -1], box)).toEqual({ status: 'no-daylight' });
    });

    it('reports a sunlit receiver for empty scenes and accepts vertical light', () => {
        expect(traceInstantShadow([0, 0, 0], [0, 0, 1], [])).toEqual({ status: 'sunlit' });
        expect(traceInstantShadow([1, 1, 0], [0, 0, 1], box)).toEqual({ status: 'shadow', sourceId: 'box' });
    });

    it('rejects invalid geometry and zero or nonfinite directions explicitly', () => {
        expect(() => traceInstantShadow([0, 0, 0], [0, 0, 0], box)).toThrow(/direction/i);
        expect(() => traceInstantShadow([NaN, 0, 0], [1, 0, 1], box)).toThrow(/receiver/i);
        expect(() => traceInstantShadow([0, 0, 0], [1, 0, 1], [{ sourceId: '', vertices: box[0].vertices }])).toThrow(/source/i);
        expect(() => traceInstantShadow([0, 0, 0], [1, 0, 1], [{ sourceId: 'bad', vertices: [[0, 0, 0], [1, 0, 0], [Infinity, 0, 0]] }])).toThrow(/vertices/i);
    });
});
