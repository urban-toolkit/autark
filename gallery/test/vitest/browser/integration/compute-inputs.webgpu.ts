import { expect, test } from 'vitest';
import type { FeatureCollection, Geometry, Polygon } from 'geojson';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import '../../../../../autk-compute/test/fixtures/gpu-errors';
import { AutkComputeEngine, ComputeGpgpu, type GpgpuPipelineParams } from '@urban-toolkit/autk-compute';
import { calibration, classifier, splitTrips } from '../../../../src/autk-compute/calibration';
import { ensureAutkIds, indexFeatures, lonLatToCrs } from '@urban-toolkit/autk-core';
import { pharmacyRoutes, type Network } from '../../../../src/autk-compute/pharmacy-routes';
import salzburg from '../../../../public/data/salzburg-junctions.geojson?raw';
import reference from '../../../../../autk-compute/test/fixtures/moran-reference.json';
import { taxiCells, adjacentCells } from '../../../../src/autk-compute/taxi-cells';
import csv from '../../../../public/data/manhattan-taxi-trips.csv?raw';
import grid from '../../../../public/data/taxi-grid.geojson?raw';
import { ROAD_LENGTH_WGSL } from '../../../../src/autk-compute/attribute-kernels';

function close(actual: unknown, expected: number, tolerance = 1e-6) {
    if (!(Math.abs(Number(actual) - expected) <= tolerance)) throw new Error(`Expected ${expected}, got ${actual}`);
}

test('Salzburg pharmacy paths match independent costs before and after the closure', gpuCase(async () => {
    const network: Network = JSON.parse(salzburg);
    const byKey = new Map(network.features.map(f => [f.properties.key, f.properties]));
    const access = network.features.filter(f => f.properties.pharmacy);
    expect(access).toHaveLength(2);
    const input = ensureAutkIds({ ...network, features: network.features.toReversed().map(f => ({
        ...f, autkId: f.properties.key === 'n13051436943' ? 0 : 2 ** 32 + Number(f.properties.key.slice(1)),
    })) });
    const graph = await pharmacyRoutes(input);
    expect(graph.switches).toHaveLength(39);
    expect(graph.longer).toBe(103);
    expect(graph.switches[0]).toBe(0);

    // Relax the original links separately from each pharmacy in double precision.
    function costs(start: string, closed: boolean) {
        const distance = new Map([[start, 0]]);
        const queue = [start];
        for (const key of queue) {
            for (const link of byKey.get(key)!.links) {
                if (link.bridge && closed) continue;
                const candidate = distance.get(key)! + link.meters;
                if (candidate >= (distance.get(link.to) ?? Infinity)) continue;
                distance.set(link.to, candidate);
                queue.push(link.to);
            }
        }
        return distance;
    }
    for (const scenario of [graph.open, graph.closed]) {
        const [a, b] = access.map(f => costs(f.properties.key, scenario === graph.closed));
        let error = 0;
        for (const { autkId, properties } of input.features) {
            const da = a.get(properties.key)!, db = b.get(properties.key)!;
            error = Math.max(error, Math.abs(scenario.distance(autkId) - Math.min(da, db)));
            if (!properties.junction) continue;
            const closest = (da < db ? access[0] : access[1]).properties.key;
            if (scenario.nearest.get(autkId)!.properties.key !== closest) throw new Error('Wrong pharmacy at ' + properties.key);
        }
        expect(error).toBeLessThan(0.005);
        const route = scenario.route(graph.switches[0]);
        const projected = route.map(([x, y]) => lonLatToCrs('EPSG:32633', x, y));
        let length = 0;
        for (let i = 1; i < projected.length; i++) {
            length += Math.hypot(projected[i][0] - projected[i - 1][0], projected[i][1] - projected[i - 1][1]);
        }
        close(length, scenario.distance(graph.switches[0]), 0.02);
        expect(route).toContainEqual(scenario.nearest.get(graph.switches[0])!.geometry.coordinates);
        const crosses = route.some(([lon, lat]) => graph.bridge.slice(1, -1).some(([x, y]) => lon === x && lat === y));
        expect(crosses).toBe(scenario === graph.open);
    }
    return { passed: ['salzburg-pharmacy-paths'] };
}));

test('gallery taxi aggregation matches PySAL for fares and trip duration', gpuCase(async () => {
    const { seed, permutations, taxi } = reference;
    const engine = new AutkComputeEngine();
    const collection = taxiCells(csv);
    // The standalone example starts a fresh session. Match grid cells by their domain keys.
    const portable: FeatureCollection<Polygon, typeof collection.features[number]['properties']> = JSON.parse(grid);
    const cells = new Map(portable.features.map(f => [f.properties.cell, f]));
    expect(cells.size).toBe(collection.features.length);
    for (const { properties, geometry } of collection.features) {
        expect(cells.get(properties.cell)).toEqual({ type: 'Feature', properties, geometry });
    }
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

test('COMPUTE17 preserves the same test rides and scores after reordering', gpuCase(async () => {
    const [header, ...rows] = csv.trim().split('\n');
    const original = splitTrips(csv);
    const lifetime = new AbortController();
    try {
        const { testing, predict } = classifier([header, ...rows.reverse()].join('\n'), lifetime.signal);
        expect(testing.features.map(f => f.properties)).toEqual(original.testing.features.map(f => f.properties));
        const source = indexFeatures(testing);
        const { collection, brier } = await predict(true, false);
        expect(collection.features).toHaveLength(3000);
        let maxError = 0, total = 0;
        for (const ride of collection.features) {
            const trip = source.get(ride.autkId)!;
            const { probability, actual } = ride.properties;
            const { km, duration_sec } = trip.properties;
            // Independent Newton fit with unit L2 penalty on the scaled distance.
            const expected = 1 / (1 + Math.exp(3.37358753 - 14.51812636 * km / 18.00765051));
            maxError = Math.max(maxError, Math.abs(expected - probability));
            total += (expected - Number(+duration_sec >= 900)) ** 2;
            if (actual !== Number(+duration_sec >= 900) || ride.properties.duration_sec !== duration_sec ||
                ride.geometry.coordinates.join() !== trip.geometry.coordinates.join()) throw new Error('Incorrect trip identity');
        }
        expect(maxError).toBeLessThan(0.0005);
        close(brier, total / source.size, 0.00001);
        const bins = calibration(collection.features.toReversed());
        const band = bins.features.find(f => f.properties.range === '70–80%')!.properties;
        expect(band.count).toBe(72);
        const long = band.sourceAutkIds.filter(id => source.get(id)!.properties.long).length;
        expect(long).toBe(51);
        expect(new Set(bins.features.flatMap(f => f.properties.sourceAutkIds))).toEqual(new Set(source.keys()));
    } finally {
        lifetime.abort();
    }
    return { passed: ['taxi-calibration'] };
}));
