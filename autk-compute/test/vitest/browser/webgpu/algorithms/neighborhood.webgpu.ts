import { rejects } from '../../../../fixtures/assertions';
import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
import { AutkComputeEngine, ComputeModel, ComputePipelineModel } from '../../../../../src';

function equal(actual: ArrayLike<number>, expected: ArrayLike<number>, name: string) {
    if (actual.length !== expected.length) throw new Error('Wrong length for ' + name);
    for (let i = 0; i < actual.length; i++)
        if (!(Math.abs(actual[i] - expected[i]) <= 1e-5))
            throw new Error(`${name}[${i}] ${actual[i]} != ${expected[i]}`);
}
function sites(xs: number[]) {
    return {
        type: 'FeatureCollection' as const,
        features: xs.map((x, i) => ({
            type: 'Feature' as const,
            geometry: null,
            autkId: 1001 + 3 * i,
            properties: { x, y: 2 * x, category: i < 2 ? 7 : -2 },
        })),
    };
}


async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    const passed: string[] = [];
    const collection = sites([0, 2, 6, 8]);
    const queries = sites([1, 4, 7]);
    const options = { collection, attributes: ['x'], parameters: { k: 2 }, resultField: 'prediction' };
    for (const [algorithm, target, expected] of [
        ['knn-regression', 'y', [2, 8, 14]],
        ['knn-classification', 'category', [7, -2, -2]],
    ] as const) {
        await rejects(() => engine.fit({ ...options, algorithm, target, parameters: { k: 5 } }), /training rows/);
        const model = await engine.fit({ ...options, algorithm, target });
        const replay = ComputeModel.fromJSON(JSON.parse(JSON.stringify(model)));
        const predictions = await replay.predict(queries);
        equal(
            predictions.features.map((f) => f.properties!.compute.prediction),
            expected,
            algorithm,
        );
        const pipeline = await engine
            .pipeline([{ algorithm: 'standardize' }, { algorithm, parameters: { k: 2 }, resultField: 'prediction' }])
            .fit({ collection, attributes: ['x'], target });
        const restored = ComputePipelineModel.fromJSON(JSON.parse(JSON.stringify(pipeline)));
        equal(
            (await restored.predict(queries)).features.map((f) => f.properties!.compute.prediction),
            expected,
            'pipeline',
        );
        const training = await engine.run({ ...options, algorithm, target, parameters: { k: 1 } });
        equal(
            training.collection.features.map((f) => f.properties!.compute.prediction),
            collection.features.map((f) => f.properties[target]),
            'self',
        );
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload([0, 2, 6, 8]);
            const response = await gpu.upload(collection.features.map((f) => f.properties[target]));
            const trained = await gpu.fit({ algorithm, input, target: response, parameters: { k: 2 } });
            gpu.release(input);
            gpu.release(response);
            const q = await gpu.upload([1, 4, 7]);
            const output = await trained.predict(q);
            const portable = await replay.predictGpu(gpu, q);
            if (gpu.readbacks.reads) throw new Error('Unexpected KNN transfer');
            equal(await gpu.read(output), expected, 'resident');
            equal(await gpu.read(portable.output!), expected, 'portable');
        });
        passed.push(algorithm + '-portable-and-resident');
    }

    await engine.workspace(async (gpu) => {
        const graph = await gpu.upload(new Uint32Array([1, 2, 2, 0, 3, 1, 4, 2, 3, 3]), 2);
        const mask = await gpu.upload(new Uint32Array([1, 1, 0, 1, 1]));
        const values = await gpu.upload([4, -3, 7, 5, -1, 5, 10, 4, 3, 1], 2);
        await rejects(() => gpu.fit({ algorithm: 'dbscan', input: values }), /reusable/);
        await rejects(() => gpu.connectedComponents(graph, { mask: values }), /mask/);
        const labels = await gpu.connectedComponents(graph, { mask });
        const mean = await gpu.neighborReduce(values, graph, 'mean');
        const votes = await gpu.neighborReduce(values, graph, 'mode');
        const sums = await gpu.neighborReduce(values, graph, 'sum', { mask });
        const max = await gpu.neighborReduce(values, graph, 'max');
        const degree = await gpu.degree(graph);
        if (gpu.readbacks.reads) throw new Error('Unexpected intermediate graph transfer');
        equal(await gpu.read(labels), [0, 0, -1, 1, 1], 'masked components');
        equal(await gpu.read(mean), [3, 5, 1.5, 1, 8.5, 4.5, 1, 3, 10, 4], 'means');
        equal(await gpu.read(votes), [-1, 5, -1, -3, 7, 4, -1, 1, 10, 4], 'votes');
        equal(await gpu.read(sums), [7, 5, 4, -3, 17, 9, 3, 1, 20, 8], 'sums');
        equal(await gpu.read(max), [7, 5, 4, 5, 10, 5, 3, 5, 10, 4], 'max');
        equal(await gpu.read(degree), [2, 2, 2, 2, 2], 'degree');
        // Nonconsecutive labels and three-way ties do not depend on neighbor order.
        const tied = await gpu.upload(new Uint32Array([0, 1, 2, 3, 4, 5]), 6);
        const categories = await gpu.upload([99, 4, -7, 99, -7, 4]);
        equal(await gpu.read(await gpu.neighborReduce(categories, tied, 'mode')), [-7], 'multiclass');
        const links = await gpu.upload(Uint32Array.from({ length: 4097 }, (_, i) => (i < 4096 ? i + 1 : i)));
        equal(await gpu.read(await gpu.connectedComponents(links)), new Uint32Array(4097), 'directed chain');
        const none = await gpu.radiusNeighbors(await gpu.upload([0, 2, 4]), { radius: 1 });
        equal(await gpu.read(await gpu.connectedComponents(none)), [0, 1, 2], 'isolated');
        equal(
            await gpu.read(await gpu.neighborReduce(values, none, 'mean', { empty: -1 })),
            [-1, -1, -1, -1, -1, -1],
            'empty',
        );
    });
    passed.push('graph-reductions-and-components');

    for (const [xs, eps, minSamples, expected] of [
        [[0, 1, 2, 3, 8], 1, 3, [0, 0, 0, 0, -1]],
        [[0, 0, 0, 2, 2], 0.1, 3, [0, 0, 0, -1, -1]],
        [[1, 3, 5], 1, 1, [0, 1, 2]],
        [[1, 3, 5], 1, 2, [-1, -1, -1]],
        [[1], 1, 2, [-1]],
        // Row 0 is a border shared by two disconnected groups. The right core comes first.
        [[0, 1, -1, 1.5, -1.5, 1.75, -1.75, 2, -2, 20], 1, 4, [0, 0, 1, 0, 1, 0, 1, 0, 1, -1]],
    ] as const) {
        const params = { algorithm: 'dbscan', parameters: { eps, minSamples } };
        const result = await engine.run({
            ...params,
            collection: sites([...xs]),
            attributes: ['x'],
            resultField: 'cluster',
        });
        equal(
            result.collection.features.map((f) => f.properties!.compute.cluster),
            expected,
            'dbscan',
        );
        if (result.model) throw new Error('Unexpected DBSCAN model');
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload(xs);
            const out = await gpu.run({ ...params, input });
            if (gpu.readbacks.bytesRead !== (minSamples > xs.length ? 0 : 4))
                throw new Error('Unexpected DBSCAN transfer');
            equal(await gpu.read(out.output!), expected, 'resident dbscan');
        });
    }
    passed.push('dbscan-boundaries-border-and-noise');
    return { passed };
}

test('neighborhood', gpuCase(runWebGpuCases));
