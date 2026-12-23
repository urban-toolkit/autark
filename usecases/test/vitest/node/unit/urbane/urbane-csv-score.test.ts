import { beforeEach, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { applyCsvIndicators } from '../../../../../src/urbane/src/data';
import type { CsvIndicator } from '../../../../../src/urbane/src/data';

const run = vi.hoisted(() => vi.fn());
vi.mock('@urban-toolkit/autk-compute', () => ({ ComputeGpgpu: class { run = run; }, ComputeRender: class {} }));
import { computeScore, SKY_EXPOSURE_FIELD } from '../../../../../src/urbane/src/compute-score';

beforeEach(() => {
    run.mockImplementation(async ({ collection }: { collection: FeatureCollection }) => ({
        ...collection, features: collection.features.map(feature => ({
            ...feature, properties: { compute: { score: feature.properties?.scoreInputs[0] } },
        })).reverse(),
    }));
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

it('isolates score inputs and resolves reordered results against session IDs', async () => {
    const source: FeatureCollection = { type: 'FeatureCollection', features: [0.25, 0.75].map((tree_norm, index) => ({
        type: 'Feature', id: 'building-' + index, autkId: index ? 0 : 2000,
        geometry: { type: 'Point', coordinates: [index, 0] },
        properties: { compute: { score: 0, sun: 2 }, sjoin: { count: { tree_norm } }, scoreInputs: 'source data' },
    })) };
    const before = structuredClone(source);
    const score = () => computeScore(source, ['tree'], [1], 0);
    run.mockRejectedValueOnce(new Error('GPU failed'));
    await expect(score()).rejects.toThrow('GPU failed');
    expect(source).toEqual(before);
    const result = await score();
    expect(source).toEqual(before);
    expect(result.features.map(f => f.properties?.compute)).toEqual([{ score: 0.25, sun: 2 }, { score: 0.75, sun: 2 }]);
    expect(result.features[0].properties?.scoreInputs).toBe('source data');
    expect(result.features[0].geometry).toBe(source.features[0].geometry);
    expect(await computeScore(result, ['tree'], [1], 0)).toBe(result);
    run.mockResolvedValueOnce({ features: [result.features[0], result.features[0]] });
    await expect(score()).rejects.toThrow(/overlap/i);
    run.mockResolvedValueOnce({ features: [] });
    await expect(score()).rejects.toThrow(/Incomplete/);
    run.mockImplementationOnce(async ({ collection }) => collection);
    await expect(score()).rejects.toThrow(/invalid computed score/);
    expect(source).toEqual(before);
});

it('identifies the shared population and scores the submitted snapshot while callers edit it', async () => {
    const source: FeatureCollection = { type: 'FeatureCollection', features: [0.25, 0.75].map((tree_norm, i) => ({
        type: 'Feature', id: i === 0 ? 'west' : 'east',
        geometry: { type: 'Point', coordinates: [i, 0] },
        properties: { sjoin: { count: { tree_norm }, avg: { skyExposure: 0, skyExposure_norm: 0 } } },
    })) };
    const initial = await computeScore(source, ['tree'], [1], 0);
    expect(source.features.map(f => f.autkId)).toEqual(initial.features.map(f => f.autkId));

    const [west, east] = source.features;
    west.autkId = 0;
    east.autkId = 2 ** 40 + 9;
    const pending = computeScore(source, ['tree'], [1], 0);
    [west.autkId, east.autkId] = [east.autkId, west.autkId];
    west.properties!.sjoin.count.tree_norm = 1;
    if (east.geometry.type === 'Point') east.geometry.coordinates[0] = 42;
    source.features.reverse();
    const result = await pending;
    expect(result.features.map(f => [f.id, f.autkId, f.properties?.compute.score])).toEqual([
        ['west', 0, 0.25], ['east', 2 ** 40 + 9, 0.75],
    ]);
    expect(result.features[0].properties?.sjoin.count.tree_norm).toBe(0.25);
    expect(result.features[1].geometry).toEqual({ type: 'Point', coordinates: [1, 0] });
});
