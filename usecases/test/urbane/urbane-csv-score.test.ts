import { beforeEach, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { applyCsvIndicators } from '../../src/urbane/csv-indicators';
import type { CsvIndicator } from '../../src/urbane/csv-indicators';

const run = vi.hoisted(() => vi.fn());
vi.mock('@urban-toolkit/autk-compute', () => ({ ComputeGpgpu: class { run = run; }, ComputeRender: class {} }));
import { computeScore, SKY_EXPOSURE_FIELD } from '../../src/urbane/compute';

beforeEach(() => {
    run.mockImplementation(async ({ collection }) => collection);
});

it('sends imported normalized values and weights into the existing GPU score calculation', async () => {
    const source: FeatureCollection = { type: 'FeatureCollection', features: ['a', 'b', 'missing'].map(code => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] },
        properties: { nta2020: code, sjoin: { count: { noise_norm: 0.2 }, avg: { skyExposure_norm: 0.3 } } },
    })) };
    const indicator: CsvIndicator = { id: 'upload1', label: 'Pollution', lowerIsBetter: true, weight: 0.5,
        values: { neighborhoods: new Map([['a', 10], ['b', 30]]), active_buildings: new Map() } };
    await computeScore(applyCsvIndicators(source, [indicator], 'neighborhoods'), ['noise'], [0.25], 0.25, [indicator]);
    const request = run.mock.calls.at(-1)![0];
    expect(request.attributeArrays).toEqual({ vals: 3 });
    expect(request.uniformArrays.weights).toEqual([0.25, 0.25, 0.5]);
    expect(request.collection.features.map((feature: { properties: { scoreInputs: number[] } }) => feature.properties.scoreInputs)).toEqual([
        [0.8, 0.3, 1], [0.8, 0.3, 0], [0.8, 0.3, 0],
    ]);
    await computeScore(applyCsvIndicators(source, [indicator], 'neighborhoods'), ['noise'], [0.25], 0.25, [indicator], ['csv.upload1', 'compute.score']);
    expect(run.mock.calls.at(-1)![0].uniformArrays.weights).toEqual([0, 0, 0.5]);
    await expect(computeScore(source, ['noise'], [0], 0, [{ ...indicator, weight: NaN }])).rejects.toThrow(/finite/);
});

it('applies configured inversions to built-in score inputs', async () => {
    const source: FeatureCollection = { type: 'FeatureCollection', features: [{
        type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] },
        properties: { sjoin: { count: { tree_norm: 0.25, noise_norm: 0.2 }, avg: { skyExposure_norm: 0.3 } } },
    }] };
    await computeScore(source, ['tree', 'noise'], [0.5, 0.5], 0, [], undefined,
        new Set(['sjoin.count.tree', SKY_EXPOSURE_FIELD]));
    expect(run.mock.calls.at(-1)![0].collection.features[0].properties.scoreInputs).toEqual([0.75, 0.2, 0.7]);
    await computeScore(source, ['tree', 'noise'], [0.5, 0.5], 0, [], undefined, new Set());
    expect(run.mock.calls.at(-1)![0].collection.features[0].properties.scoreInputs).toEqual([0.25, 0.2, 0.3]);
});
