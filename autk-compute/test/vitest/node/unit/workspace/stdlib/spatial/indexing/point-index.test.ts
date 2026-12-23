import { describe, expect, it } from 'vitest';
import { chooseStrategy, treeShape } from '../../../../../../../../src/workspace/stdlib/spatial/indexing/spatial-index';

const points = { rows: 65536, cols: 2, kind: 'f32' as const };
const budget = 128 * 1024 * 1024;

describe('Point index selection', () => {
    it('indexes large spatial joins and keeps small or high-dimensional searches direct', () => {
        expect(chooseStrategy(points, 65536, budget)).toBe('bvh');
        expect(chooseStrategy({ ...points, cols: 3 }, 65536, budget)).toBe('bvh');
        for (const cols of [1, 4, 5, 6, 8]) expect(chooseStrategy({ ...points, cols }, 65536, budget)).toBe('bvh');
        for (const cols of [9, 24]) expect(chooseStrategy({ ...points, cols }, 65536, budget)).toBe('brute-force');
        expect(chooseStrategy({ rows: 16384, cols: 6, kind: 'f32' }, 16384, budget)).toBe('brute-force');
        expect(chooseStrategy(points, 2, budget)).toBe('brute-force');
        expect(chooseStrategy({ ...points, rows: 10 }, 20000000, budget)).toBe('brute-force');
    });

    it('keeps the automatic path within the storage limit including padded leaves', () => {
        expect(treeShape(9)).toEqual({ height: 1, nodes: 3, bytes: 96 });
        expect(treeShape(17)).toEqual({ height: 2, nodes: 7, bytes: 224 });
        expect(treeShape(9, 4).bytes).toBe(120);
        expect(treeShape(9, 128).bytes).toBe(408);
        const bytes = treeShape(points.rows).bytes;
        expect(chooseStrategy(points, points.rows, bytes)).toBe('bvh');
        expect(chooseStrategy({ ...points, cols: 6 }, points.rows, bytes)).toBe('brute-force');
        expect(chooseStrategy(points, points.rows, bytes - 1)).toBe('brute-force');
    });

    it('honors explicit overrides', () => {
        expect(chooseStrategy(points, 1, budget, 'grid')).toBe('grid');
        expect(chooseStrategy(points, points.rows, budget, 'brute-force')).toBe('brute-force');
    });
});
