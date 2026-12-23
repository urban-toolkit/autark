import type { FeatureCollection, Polygon } from 'geojson';
import { describe, expect, it } from 'vitest';
import { TriangulatorBuildings as Buildings } from '../../../../src/triangulator-buildings';
import { TriangulatorBuildingWithWindows as Windows } from '../../../../src/triangulator-windows';

function square(x: number, reverse = false): Polygon {
    const ring = [[x, 0], [x + 6, 0], [x + 6, 6], [x, 6], [x, 0]];
    return { type: 'Polygon', coordinates: [reverse ? ring.reverse() : ring] };
}

function building(geometries: Polygon[], parts: Record<string, unknown>[] = []): FeatureCollection {
    return { type: 'FeatureCollection', features: [{
        type: 'Feature', id: 'tower', geometry: { type: 'GeometryCollection', geometries },
        properties: { height: 30, parts: parts.map((props, geometryIndex) => ({ geometryIndex, ...props })) },
    }] };
}

// Compare both mesh APIs at x = 6. Each wall span contributes two triangles.
function wallTriangles(input: FeatureCollection) {
    const packed = Buildings.buildPackedMesh(input, [0, 0]);
    const [chunks, components] = Buildings.buildMesh(input, [0, 0]);
    expect(components).toEqual(packed.components);
    function spans({ position, indices }: typeof packed.geometry) {
        const result = [];
        for (let i = 0; i < indices.length; i += 3) {
            const vertices = Array.from(indices.slice(i, i + 3), j => j * 3);
            if (!vertices.every(j => position[j] === 6)) continue;
            const z = vertices.map(j => position[j + 2]);
            if (Math.min(...z) < Math.max(...z)) result.push([Math.min(...z), Math.max(...z)]);
        }
        return result;
    }
    const result = spans(packed.geometry);
    expect(chunks.flatMap(c => spans({ position: c.position, indices: c.indices! }))).toEqual(result);
    return result;
}

const windows = (input: FeatureCollection, floors = 1) =>
    Windows.buildWindowLayout(input, floors).windows.filter(w => w.center[0] === 6 && w.normal[0] !== 0);

describe('building facade exposure', () => {
    it.each([false, true])('clips a raised neighbor out of a pitched part, reversed=%s', reverse => {
        const input = building([square(0, reverse), square(6)], [
            { 'roof:shape': 'pyramidal', 'roof:height': 2 }, { min_height: 8, height: 20 },
        ]);
        Object.assign(input.features[0], { autkId: 85 });
        const before = structuredClone(input);
        expect(wallTriangles(input)).toEqual([[0, 8], [0, 8], [20, 30], [20, 30]]);
        expect(input).toEqual(before);
        const samples = windows(input);
        expect(samples.map(w => [w.center[2], w.height])).toEqual([[4, 8], [25, 10]]);
        expect(samples.every(w => w.geometryIndex === 0 && w.edgeIndex === (reverse ? 2 : 1)
            && w.floorIndex === 0 && w.normal[0] === 1)).toBe(true);
        expect(new Set(samples.map(w => w.windowId)).size).toBe(2);
        expect(windows(input, 3).map(w => w.floorIndex)).toEqual([0, 2]);
    });

    it('removes opposite walls and retains only one owner per same-side band', () => {
        const input = building([square(0), square(0, true), square(6)], [{ height: 12 }, {}, { height: 7 }]);
        expect(wallTriangles(input)).toEqual([[7, 30], [7, 30]]);
        const reordered = building([square(0, true), square(6), square(0)], [{}, { height: 7 }, { height: 12 }]);
        expect(wallTriangles(reordered)).toEqual(wallTriangles(input));
        expect(windows(reordered).map(w => w.geometryIndex)).toEqual([0]);
        expect(windows(input).map(w => [w.geometryIndex, w.center[2]])).toEqual([[1, 18.5]]);
        const adjacent = building([square(0), square(6)]);
        expect(wallTriangles(adjacent)).toEqual([]);
        expect(windows(adjacent)).toEqual([]);
    });

    it('keeps disjoint elevations and separate features independent', () => {
        const input = building([square(0), square(6)], [{ height: 8 }, { min_height: 10 }]);
        expect(wallTriangles(input)).toEqual([[0, 8], [0, 8], [10, 30], [10, 30]]);
        const separate = building([square(0)]);
        separate.features.push({ ...building([square(6)]).features[0], id: 'other' });
        expect(wallTriangles(separate)).toHaveLength(4);
        const samples = windows(separate);
        expect(samples.map(w => w.sourceAutkId)).toEqual(separate.features.map(f => Reflect.get(f, 'autkId')));
        expect(samples[0].sourceAutkId).not.toEqual(samples[1].sourceAutkId);
    });

    it('matches before float32 rounding and ignores partially overlapping edges', () => {
        const near = building([square(0), square(6 + 1e-9)]);
        expect(wallTriangles(near)).toHaveLength(4);
        const partial = square(6);
        partial.coordinates[0][3][1] = 5;
        expect(wallTriangles(building([square(0), partial]))).toHaveLength(4);
    });

    it('treats a courtyard and its infill as opposite sides regardless of winding', () => {
        const courtyard: Polygon = { type: 'Polygon', coordinates: [
            [[-1, -1], [7, -1], [7, 7], [-1, 7], [-1, -1]], square(0).coordinates[0],
        ] };
        const input = building([courtyard, square(0, true)], [{}, { height: 12 }]);
        expect(wallTriangles(input)).toEqual([[12, 30], [12, 30]]);
        expect(windows(input)).toMatchObject([{ geometryIndex: 0, ringIndex: 1, center: [6, 3, 21], height: 18 }]);
    });

    it('retains polygon offsets within a MultiPolygon', () => {
        const input = building([]);
        input.features[0].geometry = { type: 'MultiPolygon', coordinates: [square(0).coordinates, square(6).coordinates] };
        expect(wallTriangles(input)).toEqual([]);
        const layout = Windows.buildWindowLayout(input, 1);
        expect(layout.windows.map(w => w.polygonIndex)).toEqual([0, 0, 0, 1, 1, 1]);
    });
});
