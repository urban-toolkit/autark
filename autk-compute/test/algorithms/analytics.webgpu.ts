import {
    ComputeRender,
    AutkComputeEngine,
    ComputeModel,
    GpuWorkspace,
    registeredAlgorithm,
    registerAlgorithm,
    unregisterAlgorithm,
} from '../../src';
import type { FeatureCollection } from 'geojson';

function expect(actual: unknown, expected: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(JSON.stringify({ actual, expected }));
}

export async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    const collection: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: [0, 2, 10, 12].map((v, i) => ({
            type: 'Feature',
            geometry: null,
            autkId: [41, 9, 18, 1][i],
            properties: { v, g: i % 2, c: 1 },
        })),
    };
    const values = (fc: FeatureCollection<null>) => fc.features.map((f) => f.properties!.compute.o);
    const params = { collection, variableMapping: { v: 'v' }, resultField: 'o', wgslBody: 'return v;' };
    const group = { type: 'group' as const, groupBy: 'g' };
    const sums = await engine.gpgpuPipeline({ ...params, scope: group, wgslBody: 'return vAt(0u)+vAt(groupSize-1u);' });
    expect(values(sums), [10, 14]);
    expect(sums.features[0].properties!.sourceAutkIds, [41, 18]);
    for (const [op, answer] of [
        ['sum', [10, 14]],
        ['mean', [5, 7]],
        ['min', [0, 2]],
        ['max', [10, 12]],
        ['count', [2, 2]],
        ['all', [0, 1]],
        ['any', [1, 1]],
    ] as const)
        expect(values(await engine.gpgpuPipeline({ ...params, scope: group, reduction: op })), answer);
    expect(
        values(
            await engine.gpgpuPipeline({
                ...params,
                scope: { type: 'collection' },
                reduction: 'sum',
                uniforms: { factor: 2 },
                wgslBody: 'return v*factor;',
            }),
        ),
        [48],
    );
    const set = {
        collection,
        variableMapping: { u: 'v' },
        members: new Map([
            [41, [18, 1]],
            [9, []],
            [18, [1]],
            [1, [9]],
        ]),
    };
    expect(
        values(
            await engine.gpgpuPipeline({
                ...params,
                scope: { type: 'feature-set', set },
                wgslBody: 'if(setSize==0u){return -1.0;} return v+uAt(0u);',
            }),
        ),
        [10, -1, 22, 14],
    );

    const secondary: FeatureCollection = {
        type: 'FeatureCollection',
        features: [1, 2].map((value) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [value, 0] },
            properties: {},
        })),
    };
    const all = await engine.gpgpuPipeline({
        ...params,
        scope: { type: 'feature-set', set: { collection: secondary, variableMapping: { point: 'geometry' } } },
        wgslBody: 'return v + point_points[pointAt(setSize-1u).pointStart].x;',
    });
    expect(values(all), [2, 4, 12, 14]);

    const ml = { collection, attributes: ['v', 'c'] };
    const z = await engine.fit({ ...ml, algorithm: 'standardize' });
    const scaled = await ComputeModel.fromJSON(JSON.parse(JSON.stringify(z))).transform(collection);
    expect(
        scaled.features.map((f) => f.properties!.compute.c_z),
        [0, 0, 0, 0],
    );
    const stats = await engine.run({ ...ml, algorithm: 'descriptive-statistics' });
    const v = stats.statistics!.v;
    expect([v.count, v.min, v.max, v.mean, v.variance], [4, 0, 12, 6, 26]);

    // Odd row count forces multiple workgroups and an incomplete final tile.
    const training: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: Array.from({ length: 4099 }, (_, i) => {
            const x = (i % 31) - 15,
                z = ((i * 7) % 19) - 9;
            return { type: 'Feature', geometry: null, properties: { x, z, y: 3 + 2 * x - 4 * z } };
        }),
    };
    const regression = {
        algorithm: 'linear-regression',
        attributes: ['x', 'z'],
        target: 'y',
        resultField: 'o',
        collection: training,
    };
    const trained = await engine.run(regression);
    const data = trained.model!.toJSON().data;
    const close = (a: number, b: number) => {
        if (!Number.isFinite(a) || Math.abs(a - b) > 1e-4) throw new Error('Expected ' + b + ' got ' + a);
    };
    close(data.coefficients[0], 2);
    close(data.coefficients[1], -4);
    close(data.intercept[0], 3);
    close(Number(trained.metrics.rmse), 0);
    close(Number(trained.metrics.rSquared), 1);
    const predicted = await ComputeModel.fromJSON(trained.model!.toJSON()).predict({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: null, properties: { x: 7, z: 0.5 } }],
    });
    close(values(predicted)[0], 15);
    // Both projected coordinates fit in f32, but their midpoint does not.
    const projected: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: [0, 1].map((i) => ({
            type: 'Feature',
            geometry: null,
            properties: { x: 10_000_000 + i, y: 2 * i },
        })),
    };
    const coordinates = { collection: projected, attributes: ['x'] };
    const summary = await engine.run({ ...coordinates, algorithm: 'descriptive-statistics' });
    expect(summary.statistics!.x.mean, 10_000_000.5);
    expect(summary.statistics!.x.variance, 0.25);
    const scale = await engine.fit({ ...coordinates, algorithm: 'standardize', resultField: 'o' });
    expect(values(await ComputeModel.fromJSON(scale.toJSON()).transform(projected)), [-1, 1]);
    const local = await engine.run({ ...regression, ...coordinates });
    expect(values(local.collection), [0, 2]);
    expect(values(await ComputeModel.fromJSON(local.model!.toJSON()).predict(projected)), [0, 2]);
    const reject = async (promise: Promise<unknown>, pattern: RegExp) => {
        try {
            await promise;
        } catch (e) {
            if (pattern.test(String(e))) return;
            throw e;
        }
        throw new Error('Expected rejection: ' + pattern);
    };
    await reject(engine.run({ ...regression, collection, attributes: ['v', 'c'], target: 'g' }), /Rank-deficient/);
    const fit = await engine.run({ ...ml, algorithm: 'kmeans', parameters: { k: 2 }, resultField: 'o' });
    expect(fit.metrics.inertia, 4);
    expect(fit.metrics.converged, true);
    const labels = values(fit.collection);
    expect(labels, [labels[0], labels[0], 1 - labels[0], 1 - labels[0]]);
    expect(
        values(await fit.model!.predict({ ...collection, features: collection.features.slice().reverse() })),
        [...labels].reverse(),
    );
    const large = await engine.run({
        algorithm: 'kmeans',
        collection: training,
        attributes: ['x', 'z'],
        parameters: { k: 3, maxIterations: 2 },
        resultField: 'o',
    });
    const centers = large.model!.toJSON().data.centroids;
    let expectedInertia = 0;
    for (const f of large.collection.features) {
        const { x, z, compute } = f.properties!;
        const distances = [0, 1, 2].map((c) => (x - centers[2 * c]) ** 2 + (z - centers[2 * c + 1]) ** 2);
        expectedInertia += Math.min(...distances);
        expect(compute.o, distances.indexOf(Math.min(...distances)));
    }
    close(Number(large.metrics.inertia) / expectedInertia, 1);

    // Every point ties, so the other centers must stay at their initial positions.
    const identical = {
        ...training,
        features: training.features.map((f) => ({ ...f, properties: { x: 10_000_001 } })),
    };
    const duplicates = await engine.run({
        algorithm: 'kmeans',
        collection: identical,
        attributes: ['x'],
        parameters: { k: 3 },
        resultField: 'o',
    });
    expect(duplicates.model!.toJSON().data.centroids, [10_000_001, 10_000_001, 10_000_001]);
    expect(
        [duplicates.metrics.inertia, duplicates.metrics.converged, values(duplicates.collection).every((v) => v === 0)],
        [0, true, true],
    );
    const limited = await engine.run({
        ...ml,
        algorithm: 'kmeans',
        parameters: { k: 2, maxIterations: 1 },
        resultField: 'o',
    });
    expect([limited.metrics.iterations, limited.metrics.converged], [1, false]);
    await reject(
        engine.run({
            algorithm: 'standardize',
            attributes: ['x'],
            collection: {
                ...training,
                features: [{ ...training.features[0], properties: { x: 2, compute: 'existing data' } }],
            },
        }),
        /non-object compute/,
    );

    // A third-party algorithm composes built-in passes on the same device buffers.
    registerAlgorithm({
        name: 'normalized-clusters',
        async execute(context) {
            const scaled = await registeredAlgorithm('standardize')!.execute(context);
            const clusters = await registeredAlgorithm('kmeans')!.execute({ ...context, input: scaled.output! });
            return { output: clusters.output };
        },
    });
    const composed = await engine.run({ ...ml, algorithm: 'normalized-clusters', resultField: 'o' });
    expect(values(composed.collection), labels);
    unregisterAlgorithm('normalized-clusters');
    registerAlgorithm({
        name: 'square',
        inputs: ['value'],
        async execute({ gpu, input }) {
            return {
                output: await gpu.map({ inputs: [input], rows: input.rows, cols: 1, body: 'return x0[i]*x0[i];' }),
            };
        },
    });
    expect(
        values(
            (await engine.run({ algorithm: 'square', collection, attributes: { value: 'v' }, resultField: 'o' }))
                .collection,
        ),
        [0, 4, 100, 144],
    );
    unregisterAlgorithm('square');
    await GpuWorkspace.run(async (gpu) => {
        const limit = Math.fround(3.4028234663852886e38);
        const extremes = await gpu.upload(new Float32Array([limit, -limit]), 2);
        for (const op of ['min', 'max'] as const)
            expect(Array.from(await gpu.read(await gpu.reduce(extremes, op))), [limit, -limit]);
        const x = await gpu.upload(new Float32Array([1, 2, 3, 4]), 2);
        expect(Array.from(await gpu.read(await gpu.multiply(x, await gpu.transpose(x)))), [5, 11, 11, 25]);
    });
    const scene = await new ComputeRender().prepare({
        mesh: {
            positions: new Float32Array([-2, -2, 2, 2, -2, 2, 2, 2, 2, -2, 2, 2]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        },
        receivers: new Float32Array([0, 0, 0, 5, 5, 0, -5, -5, 0]),
    });
    const sampling = {
        type: 'directional-interval' as const,
        start: [0, 0, 1] as const,
        end: [0.25, 0, 1] as const,
        samples: 9,
    };
    const run = await scene.run({ sampling, maxSlicesPerBatch: 2 });
    expect([run.batchCount, ...run.count, ...run.longestRun], [5, 9, 0, 0, 9, 0, 0]);
    // Applications can feed measurements back into numerical algorithms in receiver order.
    const exposure = await engine.run({
        algorithm: 'descriptive-statistics',
        attributes: ['blockedSamples'],
        collection: {
            type: 'FeatureCollection',
            features: Array.from(run.count, (blockedSamples) => ({
                type: 'Feature' as const,
                geometry: null,
                properties: { blockedSamples },
            })),
        },
    });
    expect(exposure.statistics!.blockedSamples.mean, 3);
    await reject(scene.run({ sampling, signal: AbortSignal.abort() }), /AbortError/);
    const single = await scene.run({ sampling: { type: 'directions', directions: [[0, 0, 1]] } });
    expect(Array.from(single.blocked!), [1, 0, 0]);
    const masks = await scene.run({ sampling: { ...sampling, samples: 35 }, maxSlicesPerBatch: 4, output: 'masks' });
    expect(
        masks.masks?.map((m) => Array.from(m)),
        Array.from({ length: 35 }, () => [1, 0, 0]),
    );
    await GpuWorkspace.run(async (gpu) => {
        const runs = await scene.runGpu(gpu, { sampling });
        const counts = await gpu.map({ inputs: [runs], rows: 3, cols: 1, body: 'return f32(x0[row*4u]);' });
        expect((await gpu.read(await gpu.reduce(counts, 'sum')))[0], 9);
    });
    await scene.dispose();
    await reject(scene.run({ sampling }), /disposed/);
    return {
        regression: trained.metrics,
        statistics: stats.statistics,
        groups: true,
        reductions: 7,
        ml: fit.metrics,
        extension: true,
    };
}
