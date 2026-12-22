import { AutkComputeEngine, ComputePipelineModel, type GpuAlgorithmParams } from '../../src';
import ref from './reference.json';

function equal(a: ArrayLike<number>, b: number[], tol = 1e-5) {
    if (a.length !== b.length || b.some((v, i) => !(Math.abs(a[i] - v) <= tol)))
        throw new Error('Unexpected results ' + Array.from(a).slice(0, 4) + ' vs ' + b.slice(0, 4));
}
async function rejects(action: () => unknown, pattern: RegExp) {
    try {
        await action();
    } catch (e) {
        if (pattern.test(String(e))) return;
        throw e;
    }
    throw new Error('Expected ' + pattern);
}
export async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    await engine.workspace(async (gpu) => {
        const train = await gpu.upload(ref.x.flat(), 2);
        const query = await gpu.upload(ref.query.flat(), 2);
        const target = await gpu.upload(ref.y);
        const classes = await gpu.upload(ref.label);
        const predict = async (options: GpuAlgorithmParams, expected: number[]) => {
            const model = await gpu.fit(options);
            const before = gpu.readbacks.bytesRead;
            const prediction = await model.predict(query);
            if (gpu.readbacks.bytesRead !== before) throw new Error('Prediction readback');
            equal(await gpu.read(prediction), expected);
        };
        await predict({ algorithm: 'min-max', input: train }, ref.scaled.flat());
        await predict({ algorithm: 'ridge-regression', input: train, target, parameters: { alpha: 4 } }, ref.ridge);
        await predict(
            { algorithm: 'logistic-regression', input: train, target: classes },
            ref.probability.map((x) => Number(x > 0.5)),
        );
        const kde = await gpu.fit({ algorithm: 'kde', input: train, parameters: { bandwidth: 0.65 } });
        gpu.release(train);
        equal(await gpu.read(await kde.predict(query)), ref.kde);
        const input = await gpu.upload([1, 2, 2, 2, 3, 2], 2);
        equal(await gpu.read(await gpu.correlation(input)), [1, 0, 0, 0]);
        const scaled = await gpu.run({ input, algorithm: 'min-max' });
        equal(await gpu.read(scaled.output!), [0, 0, 0.5, 0, 1, 0]);
        const singular = await gpu.upload([0, 0, 1, 1, 2, 2], 2);
        const y = await gpu.upload([0, 1, 2]);
        const ridge = await gpu.run({ algorithm: 'ridge-regression', input: singular, target: y });
        equal(await gpu.read(ridge.output!), [0.2, 1, 1.8]);
        const fit = (target: typeof y, maxIterations = 10) =>
            gpu.fit({ algorithm: 'logistic-regression', input, target, parameters: { maxIterations } });
        await rejects(() => fit(y), /binary/);
        const zero = await gpu.zeros(3);
        await rejects(() => fit(zero), /binary/);
        const both = await gpu.upload([0, 1, 0]);
        await rejects(() => fit(both, 1), /converge/);
        await rejects(() => gpu.kernelDensity(input, y, 0.5), /width/);
        const row = await gpu.upload([2]);
        await rejects(() => gpu.correlation(row), /at least two/);
    });
    const collection = {
        type: 'FeatureCollection' as const,
        features: ref.x.map(([x, y], i) => ({
            type: 'Feature' as const,
            geometry: null,
            properties: { x, y, label: ref.label[i] },
        })),
    };
    const pipeline = await engine
        .pipeline([
            { algorithm: 'min-max' },
            { algorithm: 'logistic-regression', parameters: { output: 'probability' }, resultField: 'p' },
        ])
        .fit({ collection, attributes: ['x', 'y'], target: 'label' });
    const replay = ComputePipelineModel.fromJSON(JSON.parse(JSON.stringify(pipeline)));
    const scores = await replay.predict(collection);
    if (!scores.features.every((f) => f.properties!.compute.p >= 0 && f.properties!.compute.p <= 1))
        throw new Error('Invalid probability');
    await engine.workspace(async (gpu) => {
        const x = await gpu.upload([1, 0, 0, 0]);
        const graph = {
            offsets: await gpu.upload(new Uint32Array([0, 2, 3, 4, 4])),
            indices: await gpu.upload(new Uint32Array([2, 1, 3, 3])),
            values: await gpu.upload([1, 1, 1, 1]),
        };
        const before = gpu.memory.liveBytes;
        const result = await gpu.shortestPaths(x, graph);
        equal(await gpu.read(result.distance), [0, 1, 1, 2]);
        equal(await gpu.read(result.predecessor), [0, 0, 0, 1]);
        gpu.release(result.distance);
        gpu.release(result.predecessor);
        if (gpu.memory.liveBytes !== before || gpu.memory.peakBytes <= before)
            throw new Error('Unbalanced memory accounting');
        const pair = await gpu.upload([1, 1, 0, 0]);
        await rejects(() => gpu.shortestPaths(pair, graph, { single: true }), /exactly one/);
        const empty = await gpu.zeros(4);
        await rejects(() => gpu.shortestPaths(empty, graph), /at least one/);
        await rejects(() => gpu.shortestPaths(x, { ...graph, values: empty }), /positive/);
        const n = 67;
        const reversed = {
            offsets: await gpu.upload(Uint32Array.from({ length: n + 1 }, (_, i) => Math.max(0, i - 1))),
            indices: await gpu.upload(Uint32Array.from({ length: n - 1 }, (_, i) => i)),
            values: await gpu.upload(new Float32Array(n - 1).fill(0.5)),
        };
        const path = await gpu.shortestPaths(
            await gpu.upload(Array.from({ length: n }, (_, i) => Number(i === n - 1))),
            reversed,
        );
        equal(
            await gpu.read(path.distance),
            Array.from({ length: n }, (_, i) => (n - i - 1) / 2),
        );
    });
    return {
        passed: [
            'resident-inference-and-singular-inputs',
            'binary-pipeline-replay',
            'weighted-paths-ties-and-ownership',
        ],
    };
}
