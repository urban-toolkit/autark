import type { FeatureCollection, Geometry } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import {
    inferGeometryFamily, isFeatureCollection, isLayerType, LAYER_TYPE_VALUES, resolveRenderLayerType,
    TriangulatorBuildingWithWindows, TriangulatorBuildings, TriangulatorPoints,
} from '../../../../src';

const point: Geometry = { type: 'Point', coordinates: [1, 1] };
const line: Geometry = { type: 'LineString', coordinates: [[0, 0], [10, 10]] };
const polygon: Geometry = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 0]]] };
function rows(...geometries: (Geometry | null)[]): FeatureCollection<Geometry | null> {
    return { type: 'FeatureCollection', features: geometries.map((geometry, i) => ({
        type: 'Feature', geometry, properties: { height: 15 }, autkId: 100 + i,
    })) };
}

describe('FeatureCollection contract', () => {
    it('recognizes every public layer type, including background', () => {
        expect(isLayerType('background')).toBe(true);
        expect(LAYER_TYPE_VALUES.filter(type => !isLayerType(type))).toEqual([]);
        expect(isLayerType('Background')).toBe(false);
        expect(isLayerType('unknown')).toBe(false);
    });

    it('requires the collection discriminator and a features array', () => {
        expect(isFeatureCollection(rows())).toBe(true);
        expect(isFeatureCollection({ type: 'FeatureCollection', features: {} })).toBe(false);
        expect(isFeatureCollection({ type: 'Feature', features: [] })).toBe(false);
        expect(isFeatureCollection(null)).toBe(false);
    });

    it('packs local point coordinates without losing feature identity across multipart geometries', () => {
        const input = rows({ type: 'GeometryCollection', geometries: [
            point, { type: 'MultiPoint', coordinates: [[2, 3], [4, 5, 6]] },
        ] }, point);
        input.features[0].id = 'district';
        const { instances, components } = TriangulatorPoints.buildInstances(input, [1, 2]);
        expect(Array.from(instances)).toEqual([0, -1, 1, 1, 3, 3, 0, -1]);
        expect(components).toMatchObject([
            { autkId: 100, featureId: 'district', nPoints: 3, nTriangles: 6 },
            { autkId: 101, nPoints: 1, nTriangles: 2 },
        ]);
    });

    it('classifies geometry independently from renderer and explicit semantics', () => {
        expect(inferGeometryFamily(rows())).toBeUndefined();
        expect(inferGeometryFamily(rows(null, null))).toBeUndefined();
        const mixed = rows(null, point, line, polygon);
        expect(inferGeometryFamily(mixed)).toBe('mixed');
        for (const renderer of ['map', 'compute'] as const) {
            expect(() => resolveRenderLayerType(mixed, 'district', renderer)).toThrow(/district.*mixed/);
            expect(resolveRenderLayerType(rows(null, line), 'district', renderer)).toBe('polylines');
            for (const role of ['surface', 'water', 'parks', 'polygons', 'buildings', 'roads', 'polylines'] as const) {
                expect(resolveRenderLayerType(mixed, 'district', renderer, role)).toBe(role);
            }
            expect(() => resolveRenderLayerType(rows({ type: 'Unknown' } as unknown as Geometry), 'bad', renderer, 'roads'))
                .toThrow(/feature 0.*Unknown/);
        }
        expect(resolveRenderLayerType(rows(point), 'stops', 'map')).toBe('points');
        expect(() => resolveRenderLayerType(rows(point), 'stops', 'compute')).toThrow(/unsupported/);
    });

    it('filters independent rows, retains facade identity and groups skipped rows by reason', () => {
        const source = rows(null, point, polygon, point, null);
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const [mesh] = TriangulatorBuildings.buildMesh(source, [0, 0], false, 'district');
            expect(new Set(mesh.map(chunk => chunk.autkId))).toEqual(new Set([102]));
            expect(warning).toHaveBeenCalledTimes(1);
            expect(warning).toHaveBeenCalledWith(expect.stringMatching(/district.*2 skipped.*null geometry.*2 skipped.*Point/));
            const layout = TriangulatorBuildingWithWindows.buildWindowLayout(source, 2);
            expect(layout.windows.length).toBeGreaterThan(0);
            expect(layout.windows.every(w => w.sourceAutkId === 102 && !('sourceFeatureIndex' in w))).toBe(true);
            expect(source.features).toHaveLength(5);
        } finally {
            warning.mockRestore();
        }
    });

    it('rejects invalid building parts even when another feature is renderable', () => {
        const source = rows(polygon, { type: 'GeometryCollection', geometries: [polygon, point] });
        expect(() => TriangulatorBuildings.buildMesh(source, [0, 0])).toThrow(/unsupported part geometry Point/);
        expect(() => TriangulatorBuildingWithWindows.buildWindowLayout(source, 1)).toThrow(/unsupported part geometry Point/);
    });
});
