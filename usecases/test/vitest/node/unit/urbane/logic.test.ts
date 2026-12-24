import { describe, expect, it, vi } from 'vitest';
import type { FeatureCollection, Feature } from 'geojson';

vi.mock('@urban-toolkit/autk-compute', () => ({ ComputeGpgpu: class {}, ComputeRender: class {} }));

import { decorateSkyExposureFields, computeScore } from '../../../../../src/urbane/src/compute-score';

const collection = (properties: Feature['properties']): FeatureCollection => ({
    type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties }],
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
