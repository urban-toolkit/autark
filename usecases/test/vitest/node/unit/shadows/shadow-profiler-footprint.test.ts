import { describe, expect, it } from 'vitest';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { filterPillars } from '../../../../../src/shadows/src/data';

const ring = [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]];
const polygon: Geometry = { type: 'Polygon', coordinates: ring };
const feature = (id: string, properties: Record<string, unknown>): Feature<Geometry> => ({ type: 'Feature', id, properties, geometry: polygon });

describe('pillar filtering', () => {
    it('excludes tagged pillars but retains ordinary small buildings and other structures', () => {
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [feature('pillar', { building: 'yes', man_made: 'pillar' }),
            feature('building', { building: 'yes' }), feature('shelter', { amenity: 'shelter' })] };
        const original = JSON.stringify(collection);
        const result = filterPillars(collection);
        expect(result.collection.features.map(item => item.id)).toEqual(['building', 'shelter']);
        expect(result.filteredBuildings).toBe(1);
        expect(result.filteredParts).toBe(1);
        expect(JSON.stringify(collection)).toBe(original);
    });

    it('removes tagged parts and remaps retained part metadata without altering other parts', () => {
        const mixed: Feature<Geometry> = { type: 'Feature', id: 'mixed', properties: { parts: [
            { geometryIndex: 0, man_made: 'pillar', height: 5 }, { geometryIndex: 1, height: 20 },
        ] }, geometry: { type: 'GeometryCollection', geometries: [polygon, polygon] } };
        const result = filterPillars({ type: 'FeatureCollection', features: [mixed] });
        expect(result.filteredBuildings).toBe(0);
        expect(result.filteredParts).toBe(1);
        expect(result.collection.features[0].properties?.parts).toEqual([{ geometryIndex: 0, height: 20 }]);
        expect(result.collection.features[0].geometry).toMatchObject({ type: 'GeometryCollection', geometries: [polygon] });
    });

    it('lets an explicit part tag override the building-level tag', () => {
        const mixed: Feature<Geometry> = { type: 'Feature', id: 'mixed', properties: { man_made: 'pillar', parts: [
            { geometryIndex: 0, man_made: 'tower' }, { geometryIndex: 1 },
        ] }, geometry: { type: 'GeometryCollection', geometries: [polygon, polygon] } };
        const result = filterPillars({ type: 'FeatureCollection', features: [mixed] });
        expect(result.filteredParts).toBe(1);
        expect(result.collection.features[0].properties?.parts).toEqual([{ geometryIndex: 0, man_made: 'tower' }]);
    });
});
