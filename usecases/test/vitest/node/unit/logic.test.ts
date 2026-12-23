import { describe, expect, it, vi } from 'vitest';
import type { FeatureCollection, Feature } from 'geojson';

vi.mock('@urban-toolkit/autk-compute', () => ({ ComputeGpgpu: class {}, ComputeRender: class {} }));

import { yearBand } from '../../../../src/niteroi/config';
import { prepareLstTimeseries } from '../../../../src/niteroi/compute';
import { decorateSkyExposureFields, computeScore } from '../../../../src/urbane/src/compute-score';

const collection = (properties: Feature['properties']): FeatureCollection => ({
    type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties }],
});

describe('Niterói analytical inputs', () => {
    it('maps the supported years to raster bands and rejects invalid years', () => {
        expect(yearBand(2001)).toBe('band_1');
        expect(yearBand(2024)).toBe('band_24');
        for (const year of [2000, 2025, NaN, 2001.5]) expect(() => yearBand(year)).toThrow();
    });
    it('prepares plot timestamps without mutating GPU inputs or losing compute output', () => {
        const source = collection({ lst_timeseries: [25, 26], compute: { angle: 45, intercept: 25 } });
        const output = prepareLstTimeseries(source);
        expect(output.features[0].properties).toEqual({
            lst_timeseries: [{ timestamp: '2001', value: 25 }, { timestamp: '2002', value: 26 }],
            compute: { angle: 45, intercept: 25 },
        });
        expect(source.features[0].properties?.lst_timeseries).toEqual([25, 26]);
    });
});

describe('Urbane score preparation', () => {
    it('decorates spatial-join aliases and initializes null properties', () => {
        const data = collection({ sjoin: { avg: {
            'table_osm_roads.compute.skyViewFactor': 0.7,
            'table_osm_roads.compute.skyViewFactor_norm': 0.9,
        } } });
        decorateSkyExposureFields(data);
        expect(data.features[0].properties?.sjoin.avg.skyExposure).toBe(0.7);
        expect(data.features[0].properties?.sjoin.avg.skyExposure_norm).toBe(0.9);
        const empty = collection(null);
        decorateSkyExposureFields(empty);
        expect(empty.features[0].properties?.sjoin.avg.skyExposure).toBe(0);
    });
    it('rejects mismatched or invalid GPU weight arrays', async () => {
        for (const weights of [[], [NaN], [-1]]) {
            await expect(computeScore(collection({}), ['tree'], weights, 0)).rejects.toThrow();
        }
    });
});
