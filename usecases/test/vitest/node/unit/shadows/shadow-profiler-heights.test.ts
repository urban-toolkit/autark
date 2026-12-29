import { describe, expect, it } from 'vitest';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { fillMissingBuildingHeights } from '../../../../../src/shadows/src/data';
import { prepareShadowScene } from '../../../../../src/shadows/src/geometry';

const ring = [[-87.63, 41.88], [-87.6299, 41.88], [-87.6299, 41.8801], [-87.63, 41.8801], [-87.63, 41.88]];
function building(id: string, properties: Record<string, unknown>): Feature<Geometry> {
    return { type: 'Feature', id, properties, geometry: { type: 'Polygon', coordinates: [ring] } };
}

describe('missing building heights', () => {
    it('uses the mean of one valid top height per building for missing and zero-height parts', () => {
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [
            building('measured', { height: 10 }), building('levels', { 'building:levels': 10 }),
            building('missing', {}), building('zero', { height: 0 }),
        ] };
        const original = JSON.stringify(collection);
        const result = fillMissingBuildingHeights(collection);
        expect(JSON.stringify(collection)).toBe(original);
        expect(result.averageHeight).toBe(22);
        expect(result.estimatedBuildings).toBe(2);
        expect(result.estimatedParts).toBe(2);
        expect(result.standardDeviation).toBe(12);
        expect(result.collection.features[2].properties?.parts[0].height).toBeGreaterThan(0);
        expect(result.collection.features[3].properties?.parts[0].height).toBeGreaterThan(0);
        expect(result.collection.features[2].properties?.parts[0].height).not.toBe(result.collection.features[3].properties?.parts[0].height);
        const scene = prepareShadowScene(result.collection, 'EPSG:4326');
        expect(scene.skippedBuildings).toBe(0);
        expect(new Set(scene.triangles.map(triangle => triangle.sourceId))).toEqual(new Set(['measured', 'levels', 'missing', 'zero']));
    });

    it('uses measured levels and inherited heights before estimating missing parts', () => {
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [
            building('levels', { height: null, 'building:levels': 5, min_height: '' }),
            building('inherited', { height: 23, parts: [{ geometryIndex: 0, height: '  ' }] }),
            building('raised', { min_height: null, min_level: 10 }),
        ] };
        const result = fillMissingBuildingHeights(collection);
        expect(result.averageHeight).toBe(20);
        expect(result.estimatedParts).toBe(1);
        expect(result.collection.features[0]).toBe(collection.features[0]);
        expect(result.collection.features[1]).toBe(collection.features[1]);
        expect(result.collection.features[2].properties?.parts[0].height).toBeGreaterThan(34);
        expect(prepareShadowScene(result.collection, 'EPSG:4326').skippedBuildings).toBe(0);
    });

    it('excludes an invalid base from the mean and leaves it for geometry diagnostics', () => {
        const invalid = building('invalid', { height: 40, min_height: 'bad', min_level: 2 });
        const result = fillMissingBuildingHeights({ type: 'FeatureCollection', features: [
            building('measured', { height: 20 }), invalid,
        ] });
        expect(result.averageHeight).toBe(20);
        expect(result.estimatedParts).toBe(0);
        expect(result.collection.features[1]).toBe(invalid);
    });

    it('handles independent parts and an elevated minimum without replacing valid metadata', () => {
        const feature: Feature<Geometry> = { ...building('parts', { height: 15, parts: [
            { geometryIndex: 0, height: 25 }, { geometryIndex: 1, height: 0, min_height: 30 },
        ] }), geometry: { type: 'GeometryCollection', geometries: [
            { type: 'Polygon', coordinates: [ring] }, { type: 'Polygon', coordinates: [ring] },
        ] } };
        const result = fillMissingBuildingHeights({ type: 'FeatureCollection', features: [feature] });
        expect(result.averageHeight).toBe(25);
        expect(result.collection.features[0].properties?.parts).toEqual([
            { geometryIndex: 0, height: 25 }, { geometryIndex: 1, height: 55, min_height: 30 },
        ]);
        expect(result.estimatedBuildings).toBe(1);
        expect(result.estimatedParts).toBe(1);
        expect(prepareShadowScene(result.collection, 'EPSG:4326').skippedBuildings).toBe(0);
    });

    it('uses the same estimate for missing parts of the same building', () => {
        const multi: Feature<Geometry> = { ...building('multi', {}), geometry: { type: 'GeometryCollection', geometries: [
            { type: 'Polygon', coordinates: [ring] }, { type: 'Polygon', coordinates: [ring] },
        ] } };
        const result = fillMissingBuildingHeights({ type: 'FeatureCollection', features: [building('a', { height: 10 }),
            building('b', { height: 30 }), multi] });
        const parts = result.collection.features[2].properties?.parts;
        expect(parts[0].height).toBe(parts[1].height);
    });

    it('weights each measured building once rather than weighting by its number of parts', () => {
        const multi: Feature<Geometry> = { ...building('multi', { parts: [
            { geometryIndex: 0, height: 10 }, { geometryIndex: 1, height: 20 },
        ] }), geometry: { type: 'GeometryCollection', geometries: [
            { type: 'Polygon', coordinates: [ring] }, { type: 'Polygon', coordinates: [ring] },
        ] } };
        const result = fillMissingBuildingHeights({ type: 'FeatureCollection', features: [multi, building('tall', { height: 100 }), building('missing', {})] });
        expect(result.averageHeight).toBe(60);
        expect(result.collection.features[0]).toBe(multi);
        expect(result.standardDeviation).toBe(40);
        expect(result.collection.features[2].properties?.parts[0].height).toBeGreaterThan(0);
    });

    it('uses reproducible bounded variation around the observed mean', () => {
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [building('short', { height: 10 }),
            building('tall', { height: 30 }), ...Array.from({ length: 5000 }, (_, i) => building(`missing-${i}`, {}))] };
        const first = fillMissingBuildingHeights(collection);
        const again = fillMissingBuildingHeights({ ...collection, features: [...collection.features].reverse() });
        const generated = first.collection.features.slice(2).map(feature => feature.properties?.parts[0].height as number);
        const reordered = new Map(again.collection.features.map(feature => [feature.id, feature.properties?.parts?.[0]?.height]));
        expect(generated.every((height, index) => height >= 15 && height <= 25 && height === reordered.get(`missing-${index}`))).toBe(true);
        const mean = generated.reduce((a, b) => a + b, 0) / generated.length;
        const deviation = Math.sqrt(generated.reduce((sum, value) => sum + (value - mean) ** 2, 0) / generated.length);
        expect(mean).toBeGreaterThan(19); expect(mean).toBeLessThan(21);
        expect(deviation).toBeGreaterThan(2.5); expect(deviation).toBeLessThan(3.2);
    });

    it('fails explicitly if there is no valid height from which to calculate an average', () => {
        expect(() => fillMissingBuildingHeights({ type: 'FeatureCollection', features: [building('zero', { height: 0 })] }))
            .toThrow(/no usable.*height/i);
    });
});
