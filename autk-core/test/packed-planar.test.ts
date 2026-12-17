import { expect, it } from 'vitest';
import type { FeatureCollection, Geometry } from 'geojson';
import { PolylineBuilder, TriangulatorPolygons } from '../src';
import type { LayerGeometry } from '../src/types-mesh';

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
