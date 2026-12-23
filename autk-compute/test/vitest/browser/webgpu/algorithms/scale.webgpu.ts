import { rejects } from '../../../../fixtures/assertions';
import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
import { AutkComputeEngine, ComputeModel, ComputePipelineModel } from '../../../../../src';
import type { FeatureCollection } from 'geojson';

function close(a: number, b: number, tolerance = 1e-5) {
    if (!(Math.abs(a - b) <= tolerance)) throw new Error('Expected ' + b + ' got ' + a);
}

const time = 1_735_689_600_000;
function sites(xs: number[]): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        features: xs.map((i) => ({
            type: 'Feature',
            geometry: null,
            properties: {
                x: 583000,
                y: 4500000 + i / 5,
                t: time + i,
                price: time + 3 * i,
                label: i % 2,
            },
        })),
    };
}
const column = (c: FeatureCollection<null>, key = 'v') => c.features.map((f) => f.properties!.compute[key] as number);

async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    const pair = { collection: sites([0, 1]), attributes: ['x', 'y'], resultField: 'v' };
    const db = await engine.run({ ...pair, algorithm: 'dbscan', parameters: { eps: 0.1, minSamples: 2 } });
    if (column(db.collection).join() !== '-1,-1') throw new Error('Distinct projected coordinates collapsed');
    const collection = sites([0, 1, 2, 3, 4, 5, 6]);
    const input = { collection, attributes: ['t'], resultField: 'v' };
    const query = sites([6, 1, 3, 0, 4]);
    for (const batchSize of [undefined, 1, 3, 6]) {
        const summary = await engine.run({
            collection,
            attributes: ['t', 'x', 'y'],
            algorithm: 'descriptive-statistics',
            batchSize,
        });
        const { t, x, y } = summary.statistics!;
        close(t.mean, time + 3);
        close(t.variance, 4);
        close(t.min, time);
        close(t.max, time + 6);
        close(y.mean, 4500000.6);
        close(y.variance, 0.16);
        close(x.variance, 0);
        for (const algorithm of ['standardize', 'min-max']) {
            const r = await engine.run({ ...input, algorithm, batchSize });
            const expected = (i: number) => (algorithm === 'standardize' ? (i - 3) / 2 : i / 6);
            column(r.collection).forEach((v, i) => close(v, expected(i)));
            const restored = ComputeModel.fromJSON(JSON.parse(JSON.stringify(r.model)));
            column(await restored.predict(query, { batchSize })).forEach((v, i) =>
                close(v, expected([6, 1, 3, 0, 4][i])),
            );
        }
    }
    const model = await engine.fit({ ...input, algorithm: 'linear-regression', target: 'price' });
    close(model.data.coefficients[0], 3);
    close(model.data.means[0], time + 3);
    const restored = ComputeModel.fromJSON(JSON.parse(JSON.stringify(model)));
    close(column(await restored.predict(sites([10])))[0], time + 30, 0.001);
    const knn = await engine.fit({ ...pair, algorithm: 'knn-regression', target: 'price', parameters: { k: 1 } });
    close(column(await knn.predict(sites([1])))[0], time + 3, 0.001);
    const pipeline = await engine
        .pipeline([{ algorithm: 'standardize' }, { algorithm: 'linear-regression', resultField: 'v' }])
        .fit({
            collection,
            attributes: ['t'],
            target: 'price',
        });
    const predicted = await ComputePipelineModel.fromJSON(JSON.parse(JSON.stringify(pipeline))).predict(query, {
        batchSize: 2,
    });
    column(predicted).forEach((v, i) => close(v, query.features[i].properties!.price, 0.001));
    const kde = await engine.fit({ ...pair, algorithm: 'kde', parameters: { bandwidth: 0.1 } });
    const density = column(await kde.predict(query, { batchSize: 2 }));
    close(density[1], (1 + Math.exp(-2)) / (4 * Math.PI * 0.01));
    await rejects(() => engine.run({ ...pair, algorithm: 'dbscan', batchSize: 1 }), /Batching/);
    await rejects(() => engine.run({ ...input, algorithm: 'min-max', batchSize: 0 }), /batchSize/);
    await engine.workspace(async (gpu) => {
        const batches = async function* () {
            yield new Float32Array([1, 2]);
            yield new Float32Array([6]);
        };
        const stats = await gpu.summarizeBatches(batches(), 1);
        close(gpu.readbacks.bytesRead, 0);
        close((await gpu.read(stats.mean))[0], 3);
        close((await gpu.read(stats.variance))[0], 14 / 3);
        for (const m of [stats.mean, stats.standardDeviation, stats.variance, stats.min, stats.max]) gpu.release(m);
        close(gpu.memory.liveBytes, 0);
        await rejects(() => gpu.summarizeBatches([new Float32Array([1]), new Float32Array()], 1), /nonempty/);
        close(gpu.memory.liveBytes, 0);
    });
    await engine.workspace(async (gpu) => {
        const summary = await gpu.summarizeBatches(
            [new Float32Array([4500000, 4500000.5]), new Float32Array([4500001])],
            1,
        );
        close((await gpu.read(summary.mean))[0], 4500000.5);
        close((await gpu.read(summary.variance))[0], 1 / 6);
        for (const m of [summary.mean, summary.standardDeviation, summary.variance, summary.min, summary.max])
            gpu.release(m);
        const start = await gpu.upload([0, 0, 0, 0], 2);
        for (const checkEvery of [1, 4, 8]) {
            const before = gpu.readbacks.reads;
            const fit = await gpu.iterate(start, {
                checkEvery,
                maxIterations: 9,
                tolerance: 0.1,
                step: (gpu, x) =>
                    gpu.map({ inputs: [x], rows: 2, cols: 2, body: 'return x0[i]+select(0.05,1.0,x0[i]<2.0);' }),
            });
            if (!fit.converged || fit.iterations !== 3) throw new Error('Iteration stopped too late');
            close(gpu.readbacks.reads - before, Math.ceil(3 / checkEvery));
            close((await gpu.read(fit.value))[0], 2.05);
            gpu.release(fit.value);
            close(gpu.memory.liveBytes, 16);
        }
        const cleared = await gpu.sequence([start], async (seq) => {
            const old = await seq.map({ inputs: [start], rows: 2, cols: 2, body: 'return x0[i]+9.0;' });
            seq.release(old);
            return seq.zeros(4);
        });
        close((await gpu.read(cleared))[0], 0);
        gpu.release(cleared);
        await rejects(
            () =>
                gpu.sequence([], (seq) => seq.map({ inputs: [], rows: 2, cols: 1, body: 'return undefinedVariable;' })),
            /validation/,
        );
        close(gpu.memory.liveBytes, 16);
        const aborted = new AbortController();
        await rejects(
            () =>
                engine.workspace(
                    async (outer) =>
                        outer.sequence([], async (seq) => {
                            const temp = await seq.zeros(4);
                            aborted.abort();
                            return temp;
                        }),
                    aborted.signal,
                ),
            /abort/i,
        );
    });
    return {
        passed: [
            'projected-neighborhoods',
            'time-and-model-origins',
            'batch-summaries',
            'batched-prediction',
            'iteration-parity-and-reuse',
        ],
    };
}

test('scale', gpuCase(runWebGpuCases));
