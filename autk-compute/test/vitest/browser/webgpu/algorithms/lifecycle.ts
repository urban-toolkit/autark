import { AutkComputeEngine, ComputeModel, ComputePipelineModel, registerAlgorithm, unregisterAlgorithm } from '../../../../../src';
import type { FeatureCollection } from 'geojson';

const engine = new AutkComputeEngine();
function rows(values: number[], training = false): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        features: values.map((x, i) => ({
            type: 'Feature',
            autkId: 100 + i,
            geometry: null,
            properties: { x, ...(training ? { y: 3 * x + 1 } : {}), compute: { prior: i } },
        })),
    };
}
function check(value: boolean, message: string) {
    if (!value) throw new Error(message);
}
function equal(a: unknown, b: unknown) {
    check(JSON.stringify(a) === JSON.stringify(b), JSON.stringify({ a, b }));
}
const training = rows([2, 4, 10, 12], true);
const heldOut = rows([3, 11, 17]);

export async function verifyLifecycle(reads: number[]) {
    const parameters = { k: 2, seed: 42 };
    const pipeline = engine.pipeline([
        { algorithm: 'standardize' },
        { algorithm: 'kmeans', parameters, resultField: 'label' },
    ]);
    parameters.k = 1;
    const fitted = await pipeline.fit({ collection: training, attributes: ['x'] });
    const saved = JSON.parse(JSON.stringify(fitted));
    equal(saved.steps[0].data.mean, [7]);
    equal(saved.steps[1].parameters.k, 2);
    const replay = ComputePipelineModel.fromJSON(saved);
    const start = reads.length;
    const predicted = await replay.predict(heldOut);
    equal(reads.slice(start), [12]);
    const labels = predicted.features.map((f) => f.properties!.compute.label);
    check(labels[0] !== labels[1] && labels[1] === labels[2], 'Unexpected K-means partition');
    equal(
        predicted.features.map((f) => f.properties!.compute.prior),
        [0, 1, 2],
    );
    equal(
        predicted.features.map((f) => Object.keys(f.properties!.compute)),
        Array(3).fill(['prior', 'label']),
    );
    equal((await fitted.transform(rows([11]))).features[0].properties!.compute.label, labels[1]);
    equal(heldOut.features[0].properties!.compute, { prior: 0 });
    await engine.workspace(async (gpu) => {
        const input = await gpu.upload(new Float32Array([3, 11, 17]));
        const prediction = await replay.predictGpu(gpu, input);
        equal(gpu.readbacks.reads, 0);
        equal([...(await gpu.read(prediction.output!))], labels);
        equal([...(await gpu.read(input))], [3, 11, 17]);
    });
    const before = reads.length;
    const regression = await engine
        .pipeline([{ algorithm: 'standardize' }, { algorithm: 'linear-regression', resultField: 'estimate' }])
        .fit({ collection: training, attributes: ['x'], target: 'y' });
    // Per-stage model fields and the rank check. No four-row prediction or standardized column.
    check(reads.slice(before).filter((n) => n === 16).length === 1, 'Unexpected training row read');
    const restored = ComputePipelineModel.fromJSON(JSON.parse(JSON.stringify(regression.toJSON())));
    const result = await restored.predictResult(heldOut);
    result.collection.features.forEach((f) =>
        check(Math.abs(f.properties!.compute.estimate - (3 * f.properties!.x + 1)) < 1e-4, 'Regression refit'),
    );
    await verifyFieldPipeline(reads);
    const name = 'learned-shift';
    let trained = 0;
    registerAlgorithm({
        name,
        modelFormat: 'structured',
        outputWidth: 1,
        validateParameters({ distance, normalize, weights }) {
            if (distance !== 'L1' || normalize !== true || !Array.isArray(weights) || weights[0] !== 2)
                throw new Error('Wrong options');
        },
        async execute({ gpu, input, gpuFitted, requested, fitted }) {
            if (!gpuFitted) {
                trained++;
                return {
                    model: {
                        offset: await gpu.reduce(input, 'mean'),
                        classes: ['a', 'b'],
                        tree: { left: 0, right: 1 },
                        weights: { type: 'tensor', shape: [1, 1, 2], data: [2, 0] },
                    },
                };
            }
            equal(fitted?.classes, ['a', 'b']);
            equal(fitted?.tree, { left: 0, right: 1 });
            check(requested?.output === true, 'Expected a prediction');
            const output = await gpu.mapRows({
                inputs: [input],
                constants: [gpuFitted.offset, gpuFitted.weights],
                cols: 1,
                body: 'return (x0[col]-c0[0])*c1[0];',
            });
            return { output };
        },
    });
    try {
        const options = { distance: 'L1', normalize: true, weights: [2, 0] };
        const model = await engine.fit({
            algorithm: name,
            collection: training,
            attributes: ['x'],
            parameters: options,
        });
        const restored = ComputeModel.fromJSON(JSON.parse(JSON.stringify(model)));
        equal(restored.data.offset, { type: 'matrix', rows: 1, cols: 1, kind: 'f32', data: [7] });
        equal(
            (await restored.predict(heldOut)).features.map((f) => f.properties!.compute[name]),
            [-8, 8, 20],
        );
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload(new Float32Array([2, 4, 10, 12]));
            const predictedPortable = await restored.predictGpu(gpu, input);
            equal(gpu.readbacks.reads, 0);
            equal([...(await gpu.read(predictedPortable.output!))], [-10, -6, 6, 10]);
            const initialReads = gpu.readbacks.reads;
            const local = await gpu.fit({ algorithm: name, input, parameters: options });
            const predicted = await local.predict(await gpu.upload(new Float32Array([3, 11, 17])));
            equal(gpu.readbacks.reads, initialReads);
            equal([...(await gpu.read(predicted))], [-8, 8, 20]);
        });
        equal(trained, 2);
    } finally {
        unregisterAlgorithm(name);
    }
}

async function verifyFieldPipeline(reads: number[]) {
    const name = 'center-field';
    const summarize = 'field-table';
    registerAlgorithm({
        name,
        async execute({ gpu, input, fitted }) {
            const center = fitted
                ? await gpu.upload(Float32Array.from(fitted.center))
                : await gpu.reduce(input, 'mean');
            const data = await gpu.mapRows({
                inputs: [input],
                constants: [center],
                cols: 1,
                body: 'return x0[col]-c0[0];',
            });
            return { outputs: { value: { type: 'scalar', data } }, model: { center } };
        },
    });
    registerAlgorithm({
        name: summarize,
        inputs: { value: { type: 'scalar' } },
        modelFormat: 'structured',
        async execute({ inputs, fitted, requested }) {
            if (!requested?.output) return { model: { labels: ['centered'] } };
            equal(fitted?.labels, ['centered']);
            // Borrow the prior stage's buffer as the final independent matrix.
            return { matrices: { table: inputs.value.data } };
        },
    });
    try {
        const pipeline = engine.pipeline([{ algorithm: name }, { algorithm: summarize }]);
        const start = reads.length;
        const trained = await pipeline.fit({ collection: training, attributes: ['x'] });
        const saved = JSON.parse(JSON.stringify(trained));
        const model = ComputePipelineModel.fromJSON(saved);
        const output = await model.predictResult(heldOut);
        equal(reads.slice(start), [4, 12]);
        equal([...output.matrices!.table.data], [-4, 4, 10]);
    } finally {
        unregisterAlgorithm(name);
        unregisterAlgorithm(summarize);
    }
}
