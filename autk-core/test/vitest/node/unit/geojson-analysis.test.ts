import { expect, it } from 'vitest';
import type { Polygon } from 'geojson';
import { computeGeometryCentroid, computeIntersectingClusterIds } from '../../../../src';

const box = (x: number, y: number, size: number): Polygon => ({
    type: 'Polygon',
    coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]],
});

it('weights multipart lines by 3D length and ignores repeated vertices', () => {
    // A vertical segment of length 2 and a horizontal segment of length 6.
    const centroid = computeGeometryCentroid({ type: 'MultiLineString', coordinates: [
        [[0, 0, 0], [0, 0, 2], [0, 0, 2]], [[0, 0, 2], [6, 0, 2]],
    ] });
    expect(centroid).toEqual([2.25, 0, 1.75]);
});

it('subtracts an off-center courtyard regardless of ring winding', () => {
    const outer = box(0, 0, 6).coordinates[0];
    const hole = box(1, 1, 2).coordinates[0];
    // (36 × 3 − 4 × 2) / 32 on each axis.
    for (const ring of [hole, [...hole].reverse()]) {
        expect(computeGeometryCentroid({ type: 'Polygon', coordinates: [outer, ring] })).toEqual([3.125, 3.125, 0]);
    }
});

it('weights separate polygons by their areas and preserves point multiplicity in collections', () => {
    expect(computeGeometryCentroid({ type: 'MultiPolygon', coordinates: [
        box(0, 0, 4).coordinates, box(6, 1, 2).coordinates,
    ] })).toEqual([3, 2, 0]);
    expect(computeGeometryCentroid({ type: 'GeometryCollection', geometries: [
        { type: 'Point', coordinates: [0, 0, 3] },
        { type: 'MultiPoint', coordinates: [[3, 0], [6, 6]] },
    ] })).toEqual([3, 2, 1]);
});

it('distinguishes absent positions from a zero-length line with a known location', () => {
    expect(computeGeometryCentroid(null)).toBeNull();
    expect(computeGeometryCentroid({ type: 'GeometryCollection', geometries: [] })).toBeNull();
    expect(computeGeometryCentroid({ type: 'LineString', coordinates: [[8, 9], [8, 9]] })).toEqual([8, 9, 0]);
});

it('joins intersecting polygons transitively and excludes a feature inside a hole', () => {
    const block = box(0, 0, 8);
    block.coordinates.push(box(2, 2, 4).coordinates[0].reverse());
    const groups = computeIntersectingClusterIds([
        { id: 7, geometry: block }, { id: 'far', geometry: box(10, 0, 2) },
        { id: 'bridge', geometry: box(7, 0, 4) }, { id: 'inside', geometry: box(3, 3, 1) },
        { id: 'empty', geometry: null },
    ]);
    expect(groups.size).toBe(4);
    expect(groups.has('empty')).toBe(false);
    expect(groups.get('7')).toBe(groups.get('bridge'));
    expect(groups.get('far')).toBe(groups.get('bridge'));
    expect(groups.get('inside')).not.toBe(groups.get('7'));
    expect(new Set(groups.values())).toEqual(new Set([0, 1]));
});
