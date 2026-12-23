import { expect, it } from 'vitest';
import type { Ring } from '@urban-toolkit/autk-core';
import { regionPredicate } from '../../../../src';

it('rejects a nonadjacent vertex touching the interior of an edge', () => {
  const touching: Ring = [[0, 0], [4, 0], [4, 3], [2, 0], [0, 3], [0, 0]];
  expect(() => regionPredicate(touching, 'shape')).toThrow(/self-intersect/);
});

it('accepts disjoint collinear edges along the sides of a concave region', () => {
  const ring: Ring = [[0, 0], [4, 0], [4, 4], [3, 4], [3, 2], [1, 2], [1, 4], [0, 4], [0, 0]];
  expect(regionPredicate(ring, 'shape')).toContain('ST_Covers');
});
