import { describe, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { applyCsvIndicators, parseIndicatorCsv, prepareCsvPoints } from '../../src/urbane/csv-indicators';
import type { CsvIndicator } from '../../src/urbane/csv-indicators';

const indicator: CsvIndicator = { id: 'upload1', label: 'Income', weight: 0, lowerIsBetter: false,
    values: { neighborhoods: new Map([['001', 10], ['002', 30]]), active_buildings: new Map([['b0', 20], ['b1', 80]]) } };
const neighborhoods: FeatureCollection = { type: 'FeatureCollection', features: ['001', '002', '003'].map(nta2020 => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { nta2020 },
})) };

describe('Urbane spatial CSV indicators', () => {
    it('automatically reads latitude/longitude and counts observations, including repeated record keys', () => {
        const table = parseIndicatorCsv('\uFEFFkey,Latitude,Longitude,Income\nx,40.7,-74,10\nx,40.8,-73.9,30\n');
        const { collection } = prepareCsvPoints(table, 'count');
        expect(collection.features.map(feature => feature.geometry.coordinates)).toEqual([[-74, 40.7], [-73.9, 40.8]]);
        expect(collection.features.map(feature => feature.properties)).toEqual([{ key: 1, value: 1 }, { key: 2, value: 1 }]);
    });

    it('keeps blank numeric observations missing for averages and sums', () => {
        const table = parseIndicatorCsv('latitude,longitude,value\n40.7,-74,0\n40.8,-74,');
        const { collection, missingValues } = prepareCsvPoints(table, 'avg', 'value');
        expect(collection.features.map(feature => feature.properties?.value)).toEqual([0, null]);
        expect(missingValues).toBe(1);
    });

    it('attaches the same indicator at both levels, preserves identity, and normalizes the current view', () => {
        const joined = applyCsvIndicators(neighborhoods, [indicator], 'neighborhoods');
        expect(joined.features.map(feature => feature.properties?.csv.upload1)).toEqual([10, 30, null]);
        expect(joined.features.map(feature => feature.properties?.csvNormalized.upload1)).toEqual([0, 1, 0]);
        expect(neighborhoods.features[0].properties?.csv).toBeUndefined();
        const buildings: FeatureCollection = { type: 'FeatureCollection', features: ['b0', 'b1'].map(id => ({
            type: 'Feature', id, geometry: { type: 'Point', coordinates: [0, 0] }, properties: {},
        })) };
        const buildingValues = applyCsvIndicators(buildings, [indicator], 'active_buildings');
        expect(buildingValues.features.map(feature => feature.properties?.csv.upload1)).toEqual([20, 80]);
        expect(buildingValues.features.map(feature => feature.id)).toEqual(['b0', 'b1']);
        expect(applyCsvIndicators({ ...buildings, features: [buildings.features[1]] }, [indicator], 'active_buildings')
            .features[0].properties?.csvNormalized.upload1).toBe(0);
    });

    it('does not reward missing aggregates when lower values are better', () => {
        const joined = applyCsvIndicators(neighborhoods, [{ ...indicator, lowerIsBetter: true }], 'neighborhoods');
        expect(joined.features.map(feature => feature.properties?.csvNormalized.upload1)).toEqual([1, 0, 0]);
    });

    it.each([
        ['key,value\na,1', /latitude and longitude/],
        ['latitude,longitude\n,-74', /invalid latitude/],
        ['latitude,longitude\n91,-74', /invalid latitude/],
        ['latitude,longitude\n40,Infinity', /invalid latitude/],
    ])('rejects invalid point files: %s', (csv, error) => {
        expect(() => prepareCsvPoints(parseIndicatorCsv(csv), 'count')).toThrow(error);
    });

    it('rejects invalid numeric columns and malformed CSVs', () => {
        expect(() => prepareCsvPoints(parseIndicatorCsv('latitude,longitude,value\n40,-74,abc'), 'sum', 'value')).toThrow(/finite/);
        expect(() => prepareCsvPoints(parseIndicatorCsv('latitude,longitude\n40,-74'), 'avg', 'latitude')).toThrow(/numeric column/);
        expect(() => parseIndicatorCsv('key,KEY\na,b')).toThrow(/uniquely/);
        expect(() => parseIndicatorCsv('key,value\na,b,c')).toThrow(/row 2/);
    });
});
