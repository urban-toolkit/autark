import { expect, it } from 'vitest';
import type { FeatureCollection, Geometry } from 'geojson';
import { offsetPolyline, PolylineBuilder, TriangulatorPolygons, TriangulatorPolylines } from '../../../../src';
import type { LayerGeometry } from '../../../../src/types-mesh';

const origin = [10, 20];
const ring = [[10, 20], [18, 20], [18, 28], [10, 28], [10, 20]];
const hole = [[11, 21], [11, 22], [12, 22], [12, 21], [11, 21]];

function collection(...parts: Geometry[]): FeatureCollection {
    return { type: 'FeatureCollection', features: parts.map((geometry, id) => ({
        type: 'Feature', id, properties: {}, geometry,
    })) };
}

function checkPacked(chunks: LayerGeometry[], packed: LayerGeometry[]) {
    expect(packed).toHaveLength(1);
    let start = 0;
    const expected = chunks.flatMap(chunk => {
        const rebased = Array.from(chunk.indices!, id => id + start);
        start += chunk.position.length / 2;
        return rebased;
    });
    expect(Array.from(packed[0].position)).toEqual(chunks.flatMap(chunk => Array.from(chunk.position)));
    expect(Array.from(packed[0].indices!)).toEqual(expected);
}

it('rebases fills and borders across holes and multipart features', () => {
    const input = collection({ type: 'Polygon', coordinates: [ring, hole] },
        { type: 'MultiPolygon', coordinates: [[ring], [ring, hole]] });
    const [fills, components] = TriangulatorPolygons.buildMesh(input, origin);
    const [edges, borders] = TriangulatorPolygons.buildBorder(input, origin);
    const [mesh, ranges] = TriangulatorPolygons.buildMesh(input, origin, 'polygons', true);
    const [border, edgeRanges] = TriangulatorPolygons.buildBorder(input, origin, true);
    checkPacked(fills, mesh);
    checkPacked(edges, border);
    expect(ranges).toEqual(components);
    expect(edgeRanges).toEqual(borders);
    expect(components.map(c => c.featureId)).toEqual([0, 1]);
});

it.each(['roads', 'polylines'] as const)('rebases %s with junctions and closed paths', role => {
    const input = collection({ type: 'MultiLineString', coordinates: [
        [[0, 0], [5, 0], [10, 0]], [[5, 0], [5, 10]],
    ] }, { type: 'LineString', coordinates: ring });
    const original = PolylineBuilder.build(input, origin, role, role);
    const packed = PolylineBuilder.build(input, origin, role, role, true);
    checkPacked(original.geometry, packed.geometry);
    expect(packed.components).toEqual(original.components);
    expect(packed.attributes).toEqual(original.attributes);
    expect(packed.widths).toEqual(original.widths);
});

it('buffers a bent path with mitered corners despite repeated vertices', () => {
    const ring = offsetPolyline([[0, 0], [10, 0], [10, 0], [10, 10]], 2);
    expect(ring.at(-1)).toEqual(ring[0]);
    expect(ring).toContainEqual([8, 2]);
    expect(ring).toContainEqual([12, -2]);
    expect(offsetPolyline([[1, 1], [1, 1]], 2)).toEqual([]);
    expect(offsetPolyline([[0, 0], [1, 0]], 0)).toEqual([]);
});

it('buffers each line by its own half-width and rebases XY to the requested origin', () => {
    const input = collection(
        { type: 'LineString', coordinates: [[10, 20], [20, 20]] },
        { type: 'MultiLineString', coordinates: [[[10, 30], [20, 30]], [[10, 40], [20, 40]]] },
    );
    const [mesh, ranges] = TriangulatorPolylines.buildMesh(input, origin, feature => Number(feature.id) + 1);
    expect(ranges.map(r => r.featureId)).toEqual([0, 1]);
    const bounds = mesh.map(({ position }) => {
        const xs = position.filter((_, i) => i % 2 === 0);
        const ys = position.filter((_, i) => i % 2 === 1);
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    });
    expect(bounds).toEqual([[0, -1, 10, 1], [0, 8, 10, 12], [0, 18, 10, 22]]);
});

it('keeps open paths separate when producing fills, borders and strokes from one collection', () => {
    const [feature] = collection({ type: 'GeometryCollection', geometries: [
        { type: 'LineString', coordinates: [[10, 20], [14, 20], [14, 23]] },
        { type: 'MultiLineString', coordinates: [
            [[10, 30], [14, 30], [14, 33]], [[10, 40], [14, 40], [14, 43]],
        ] },
    ] }).features;
    const fills = TriangulatorPolygons.geometryCollectionToMesh(feature, origin);
    const edges = TriangulatorPolygons.geometryCollectionToBorderMesh(feature, origin);
    const strokes = TriangulatorPolylines.geometryCollectionToPolyline(feature, origin, 1);
    for (const pieces of [fills, edges, strokes]) expect(pieces).toHaveLength(3);
    for (const [i, y] of [0, 10, 20].entries()) {
        expect(fills[i].flatCoords).toEqual([0, y, 4, y, 4, y + 3]);
        expect([...fills[i].flatIds].sort()).toEqual([0, 1, 2]);
        expect(edges[i].flatIds).toEqual([0, 1, 1, 2]);
        const ys = strokes[i].flatCoords.filter((_, index) => index % 2 === 1);
        expect([Math.min(...ys), Math.max(...ys)]).toEqual([y - 1, y + 3]);
        expect(strokes[i].flatIds.length).toBeGreaterThan(3);
    }
});
