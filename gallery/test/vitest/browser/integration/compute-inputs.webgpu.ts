import { test } from 'vitest';
import type { Geometry } from 'geojson';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import '../../../../../autk-compute/test/fixtures/gpu-errors';
import { AutkComputeEngine, ComputeGpgpu, type GpgpuPipelineParams } from '@urban-toolkit/autk-compute';
import reference from '../../../../../autk-compute/test/fixtures/moran-reference.json';
import { taxiCells, adjacentCells } from '../../../../src/autk-compute/taxi-cells';
import csv from '../../../../public/data/manhattan-taxi-trips.csv?raw';
import { ROAD_LENGTH_WGSL } from '../../../../src/autk-map/road-length';

function close(actual: unknown, expected: number, tolerance = 1e-6) {
    if (!(Math.abs(Number(actual) - expected) <= tolerance)) throw new Error(`Expected ${expected}, got ${actual}`);
}

test('gallery taxi aggregation matches PySAL for fares and trip duration', gpuCase(async () => {
    const { seed, permutations, taxi } = reference;
    const engine = new AutkComputeEngine();
    const collection = taxiCells(csv);
    const observations = [];
    for (const diagonal of [false, true]) {
        const neighbors = adjacentCells(collection, diagonal);
        for (const attr of ['fare', 'minutes'] as const) {
            const key = `${attr}${diagonal ? 8 : 4}` as const;
            const ref = taxi[key];
            close(collection.features.length, ref.n);
            close([...neighbors.values()].filter((ids) => !ids.length).length, ref.islands);
            close(
                [...neighbors.values()].reduce((s, ids) => s + ids.length, 0),
                ref.edges,
            );
            const { metrics } = await engine.run({
                algorithm: 'moran-i',
                collection,
                attributes: [attr],
                weights: { neighbors },
                parameters: { seed, permutations },
            });
            close(metrics.moranI, ref.moranI);
            close(metrics.pValue, ref.pValue);
            close(metrics.expected, -1 / (ref.n - 1));
            observations.push({ key, ...metrics });
        }
    }
    return { passed: ['moran-pysal-taxi-grid'], observations };
}));

test('gallery road length excludes gaps between parts', gpuCase(async () => {
    const geometryCollection: GpgpuPipelineParams<Geometry | null>['collection'] = {
        type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: {
                type: 'MultiLineString', coordinates: [[[10000, 0], [10003, 0]], [[0, 0], [0, 4]]],
            } },
            { type: 'Feature', properties: {}, geometry: null },
        ],
    };
    const roadResult = await new ComputeGpgpu().run({
        collection: geometryCollection, variableMapping: { road: 'geometry' },
        wgslBody: ROAD_LENGTH_WGSL, resultField: 'out',
    });
    const lengths = roadResult.features.map(feature => feature.properties?.compute.out);
    if (lengths[0] !== 7 || lengths[1] !== 0) throw new Error(`Unexpected multipart lengths: ${lengths}`);
    return { passed: ['multipart-road-length'] };
}));
