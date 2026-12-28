import { expect, it } from 'vitest';
import { ComputeGpgpu, ComputeRender, type DirectionalInput } from '../src/index';
import { projections, SLICE_FLOATS } from '../src/render/projection';

it('fits interval projections independently of batch boundaries', () => {
    const points = new Float32Array([1, 0, 1, 0, 0, 0, 0, 0, -1, 1, 1, 0, 0, 0, 0, 0]);
    const interval = {
        type: 'directional-interval' as const,
        start: [0, 0, 1] as const,
        end: [1, 0, 1] as const,
        samples: 3,
    };
    const packed = projections(interval, new Float32Array(), points, 32, 0);
    expect(packed.slice(1, 1)).toEqual(packed.slice(0, 3).slice(SLICE_FLOATS, 2 * SLICE_FLOATS));
    expect(packed.slice(1, 1)[2]).toBeCloseTo(-Math.tan(Math.PI / 8));
    expect(() => projections({ ...interval, end: [1, 0, 0] }, new Float32Array(), points, 32, 0)).toThrow(/90 degrees/);
});

it('supports half-open directional intervals and validates projective matrices at f32 precision', () => {
    const interval = {
        type: 'directional-interval' as const,
        start: [0, 0, 1] as const,
        end: [1, 0, 1] as const,
        samples: 60,
        includeEnd: false,
    };
    const points = new Float32Array(8);
    const empty = new Float32Array();
    const steps: number[] = [];
    const views = projections(interval, empty, points, 64, 0, ({ direction, index }) => {
        steps.push(index);
        expect(Math.atan2(direction[0], direction[2])).toBeCloseTo((index * Math.PI) / 240, 10);
        return [1, 0, 0, 0, 1, 0, index, 0, 1];
    });
    const last = views.slice(59, 1);
    expect(steps).toEqual([59]);
    expect(last[24]).toBe(59);
    expect(last[2]).toBeCloseTo(-Math.tan(((Math.PI / 4) * 59) / 60));
    expect(views.slice(0, 60).slice(-SLICE_FLOATS)).toEqual(last);
    for (const matrix of [[], [1, 0, 0, 0, 1, 0, 0, 0, 1e-90], [1, 0, 0, 0, 1, 0, 0, 0, Infinity]]) {
        expect(() => projections(interval, empty, points, 64, 0, matrix)).toThrow(/projection/);
    }
    expect(() => projections(interval, empty, points, 64, 0, () => [1, 0, 0, 1, 0, 0, 0, 0, 1]).slice(0, 1)).toThrow(
        /invertible/,
    );
});

const mesh = { positions: new Float32Array([0, 0, 1, 2, 0, 1, 0, 2, 1]) };
const receivers = new Float32Array([1, 2, 0]);

it.each<[string, DirectionalInput, RegExp]>([
    ['another mode', { mode: 'pixels', mesh } as unknown as DirectionalInput, /directional scenes only/],
    ['missing index', { mesh: { ...mesh, indices: new Uint32Array([0, 1, 3]) } }, /triangles/],
    ['incomplete position', { mesh, receivers: new Float32Array(2) }, /dimensions/],
    ['nonfinite position', { mesh, receivers: new Float32Array([Infinity, 0, 0]) }, /coordinates/],
    ['zero normal', { mesh, receivers, normals: new Float32Array(3) }, /nonzero/],
    ['normal count', { mesh, receivers, normals: new Float32Array(6) }, /dimensions/],
])('rejects %s before allocating a directional scene', async (_, input, reason) => {
    await expect(new ComputeRender().prepare(input)).rejects.toThrow(reason);
});

const mask = new Uint8Array([1, 0]);

it.each([
    { reason: 'missing masks', masks: [], order: [0] },
    { reason: 'inconsistent dimensions', masks: [mask, new Uint8Array([1])], order: [0] },
    { reason: 'empty sequence', masks: [mask], order: [] },
    ...[-2, 0.5, 1].map(index => ({ reason: 'invalid index ' + index, masks: [mask], order: [index] })),
])('rejects $reason before dispatch', async ({ masks, order }) => {
    await expect(new ComputeGpgpu().reduceRuns(masks, order)).rejects.toThrow(/mask dimensions or sequence/);
});
