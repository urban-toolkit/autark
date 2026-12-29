import { casterLayer } from '../../../../../src/shadows/src/compute-raycast';
import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import { describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import { buildPreviewGrid } from '../../../../../src/shadows/src/grid';
import { prepareShadowScene, sampleBuildingSurfaces } from '../../../../../src/shadows/src/geometry';

function building(id: string, height?: number): Feature<Polygon> {
    return { type: 'Feature', id, properties: height === undefined ? {} : { height }, geometry: {
        type: 'Polygon', coordinates: [[[-87.63, 41.88], [-87.6299, 41.88], [-87.6299, 41.8801], [-87.63, 41.8801], [-87.63, 41.88]]],
    } };
}

describe('Chicago shadow scene', () => {
    it('keeps building IDs on filtered and reordered triangles, independently of building names', () => {
        const high = 2 ** 42 + 11;
        const buildings: FeatureCollection = { type: 'FeatureCollection', features: [
            { ...building('first', 12), ...{ autkId: high } },
            { ...building('last', 8), ...{ autkId: 0 } },
        ] };
        const scene = prepareShadowScene(buildings, 'EPSG:4326');
        const { layer, sourceName } = casterLayer(scene.triangles.slice(1).reverse());
        expect(new Set(layer.triangles.map(t => t.autkId))).toEqual(new Set([high, 0]));
        for (const triangle of layer.triangles) {
            expect(sourceName(triangle.autkId)).toBe(triangle.autkId === high ? 'first' : 'last');
        }
        const triangle = scene.triangles[0];
        expect(() => casterLayer([triangle, { ...triangle, sourceId: 'conflict' }])).toThrow(/Conflicting/);
    });

    it('transforms receiver bounds from the same workspace as the buildings', () => {
        const scene = prepareShadowScene({ type: 'FeatureCollection', features: [building('a', 20)] }, 'EPSG:4326');
        const grid = buildPreviewGrid(scene.origin, [-87.63, 41.88, -87.6299, 41.8801], 1, scene.crs, scene.workspaceCrs);
        expect(traceInstantShadow(grid.receivers[0], [0, 0, 1], scene.triangles)).toEqual({ status: 'shadow', sourceId: 'a' });
    });

    it('keeps unprojected caller data intact when a scene already uses the metric CRS', () => {
        const source = building('building-a', 20);
        source.geometry.coordinates = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [source] };
        const before = structuredClone(collection);
        expect(prepareShadowScene(collection, 'EPSG:32616').triangles.length).toBeGreaterThan(0);
        expect(collection).toEqual(before);
    });

    it('projects buildings to a local metric mesh with stable IDs and does not mutate its input', () => {
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [building('building-a', 20)] };
        const before = JSON.stringify(collection);
        const scene = prepareShadowScene(collection, 'EPSG:4326');
        expect(JSON.stringify(collection)).toBe(before);
        expect(scene.crs).toBe('EPSG:32616');
        expect(scene.triangles.length).toBeGreaterThan(0);
        expect(new Set(scene.triangles.map(triangle => triangle.sourceId))).toEqual(new Set(['building-a']));
        expect(scene.skippedBuildings).toBe(0);
        // A point at the footprint center lies under the 20 m roof.
        expect(traceInstantShadow([0, 0, 0], [0, 0, 1], scene.triangles)).toEqual({ status: 'shadow', sourceId: 'building-a' });
        expect(scene.triangles.every(triangle => triangle.vertices.every(vertex => Math.abs(vertex[0]) < 1000 && Math.abs(vertex[1]) < 1000))).toBe(true);
    });

    it('creates source-qualified receiver points and outward normals for visible building surfaces', () => {
        const scene = prepareShadowScene({ type: 'FeatureCollection', features: [building('a', 20), building('b', 30)] }, 'EPSG:4326');
        const samples = sampleBuildingSurfaces(scene.triangles);
        expect(new Set(samples.map(sample => sample.sourceId))).toEqual(new Set(['a', 'b']));
        expect(samples.some(sample => sample.normal[2] > 0.9)).toBe(true);
        expect(samples.some(sample => Math.abs(sample.normal[2]) < 0.1)).toBe(true);
        expect(samples.filter(sample => Math.abs(sample.normal[2]) < 0.1)
            .every(sample => sample.point[0] * sample.normal[0] + sample.point[1] * sample.normal[1] > 0)).toBe(true);
        expect(samples.every(sample => Math.abs(Math.hypot(...sample.normal) - 1) < 1e-9)).toBe(true);
        expect(samples.every(sample => sample.area > 0)).toBe(true);
    });

    it('keeps a raised floor as an occluder but samples only the roof and walls', () => {
        const slab = building('slab', 10);
        slab.properties!.min_height = 5;
        slab.geometry.coordinates = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]];
        const { triangles } = prepareShadowScene({ type: 'FeatureCollection', features: [slab] }, 'EPSG:32616');
        const floor = triangles.filter(t => t.vertices.every(v => v[2] === 5));
        expect(floor).toHaveLength(2);
        const samples = sampleBuildingSurfaces(triangles);
        // A 100 m² roof and four 50 m² walls.
        expect(samples.reduce((sum, sample) => sum + sample.area, 0)).toBeCloseTo(300);
        expect(sampleBuildingSurfaces(floor)).toHaveLength(0);
    });

    it('reports missing heights rather than inventing geometry', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const scene = prepareShadowScene({ type: 'FeatureCollection', features: [building('a', 20), building('b')] }, 'EPSG:4326');
            expect(scene.skippedBuildings).toBe(1);
            expect(scene.triangles.every(triangle => triangle.sourceId === 'a')).toBe(true);
        } finally { warn.mockRestore(); }
    });

    it('rejects missing or duplicate source IDs', () => {
        const a = building('a', 20);
        expect(() => prepareShadowScene({ type: 'FeatureCollection', features: [a, a] }, 'EPSG:4326')).toThrow(/duplicate/i);
        expect(() => prepareShadowScene({ type: 'FeatureCollection', features: [{ ...a, id: undefined }] }, 'EPSG:4326')).toThrow(/id/i);
    });
});
