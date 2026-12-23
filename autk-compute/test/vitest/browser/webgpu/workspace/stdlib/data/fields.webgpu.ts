import { ensureAutkIds } from '@urban-toolkit/autk-core';
import { test } from 'vitest';
import { gpuCase } from '../../../../../../../../test/fixtures/webgpu';
import '../../../../../../fixtures/gpu-errors';
import { AutkComputeEngine, ComputeModel, registerAlgorithm, unregisterAlgorithm } from '../../../../../../../src';
import type { FeatureCollection } from 'geojson';

function equal(actual: unknown, expected: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(JSON.stringify({ actual, expected }));
}

async function rejects(call: () => Promise<unknown>, pattern: RegExp) {
    try {
        await call();
    } catch (error) {
        if (pattern.test(String(error))) return;
        throw error;
    }
    throw new Error('Expected rejection ' + pattern);
}

const schema = {
    h: { type: 'scalar' },
    xy: { type: 'vector', length: 2 },
    table: { type: 'matrix', rows: 2, cols: 1 },
    ragged: { type: 'matrix', rows: 'auto', cols: 2 },
    trace: { type: 'sequence', shape: [2] },
    empty: { type: 'sequence' },
    regular: { type: 'timeseries', length: 2 },
    variable: { type: 'timeseries' },
    stamps: { type: 'timeseries', irregular: true, channels: 2 },
    rgb: { type: 'image', height: 1, width: 2, channels: 3 },
    patch: { type: 'image', height: 1, width: 2 },
    cube: { type: 'tensor', shape: [1, 2, 1] },
    location: { type: 'geometry' },
} as const;
const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [1, 2, 3].map((h, i) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [h, 0, 10] },
        properties: {
            h,
            y: 10 * h,
            target: [10 * h, h],
            xy: [h, -h],
            table: [[0], [h]],
            ragged: i
                ? [
                      [1, 2],
                      [h, h],
                  ]
                : [],
            trace: i === 1 ? [] : [[0, h]],
            empty: [],
            regular: [0, h],
            variable: Array(i).fill(h),
            stamps: i
                ? [
                      [0, h, 0],
                      [5, h, h],
                  ]
                : [],
            rgb: [
                [
                    [1, 2, 3],
                    [4, 5, h],
                ],
            ],
            patch: [[0, h]],
            cube: [[[1], [h]]],
        },
    })),
};
const attributes = Object.fromEntries(
    Object.keys(schema)
        .reverse()
        .map((k) => [k, k === 'location' ? 'geometry' : k]),
);

async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    const algorithm = 'fields-roundtrip';
    const supervised = 'fields-supervised';
    registerAlgorithm({
        name: algorithm,
        inputs: schema,
        async execute({ gpu, inputs }) {
            const data = await gpu.mapRows({ inputs: [inputs.patch.data], cols: 2, body: 'return x0[col]+1.0;' });
            const points = await gpu.mapRows({
                inputs: [inputs.location.points],
                cols: 4,
                body: 'return x0[col]+select(0.0,1.0,col==0u);',
            });
            return {
                outputs: { ...inputs, patch: { ...inputs.patch, data }, location: { ...inputs.location, points } },
                matrices: { transposed: await gpu.transpose(inputs.xy.data) },
            };
        },
    });
    registerAlgorithm({
        name: supervised,
        inputs: { h: { type: 'scalar' } },
        requiresTarget: true,
        targetWidth: 2,
        async execute({ gpu, inputs, target, fitted, gpuFitted }) {
            const pair = gpuFitted?.pair ?? (target ? await gpu.reduce(target, 'min') : await gpu.upload(Float32Array.from(fitted!.pair), 2));
            const data = await gpu.mapRows({
                inputs: [inputs.h.data],
                constants: [pair],
                cols: 2,
                body: 'return c0[col]+x0[0];',
            });
            return { model: { pair }, outputs: { prediction: { type: 'vector', length: 2, data } } };
        },
    });
    try {
        const result = await engine.run({ algorithm, collection, attributes });
        for (const [i, f] of result.collection.features.entries()) {
            const original = collection.features[i];
            equal(f.geometry, original.geometry);
            equal(original.properties!.compute, undefined);
            for (const key of Object.keys(schema)) {
                const expected =
                    key === 'patch'
                        ? [[1, i + 2]]
                        : key === 'location'
                          ? { type: 'Point', coordinates: [i + 2, 0, 10] }
                          : original.properties![key];
                equal(result.outputs![key][i], expected);
                equal(f.properties!.compute[key], expected);
            }
        }
        const transformed = await engine.gpgpuPipeline({
            collection,
            inputs: { image: schema.patch },
            attributes: { image: 'patch' },
            async execute({ gpu, inputs }) {
                const data = await gpu.mapRows({ inputs: [inputs.image.data], cols: 2, body: 'return x0[col]*2.0;' });
                return { outputs: { doubled: { ...inputs.image, data } } };
            },
        });
        equal(transformed.features[1].properties!.compute.doubled, [[0, 4]]);
        const m = result.matrices!.transposed;
        equal([m.rows, m.cols, ...m.data], [2, 3, 1, 2, 3, -1, -2, -3]);
        const training = { algorithm: supervised, collection, attributes: { h: 'h' }, target: ['y', 'h'] };
        await rejects(() => engine.fit({ ...training, target: 'y' }), /target width/);
        const model = ComputeModel.fromJSON((await engine.fit(training)).toJSON());
        equal((await model.predict(collection)).features[1].properties!.compute.prediction, [12, 3]);
        await engine.workspace(async (gpu) => {
            const inputs = await gpu.uploadFields(collection, schema);
            const forwarded = await gpu.gpgpuPipeline({
                collection,
                inputs: schema,
                async execute({ inputs }) {
                    return { outputs: inputs };
                },
            });
            const a = await gpu.run({ algorithm, inputs: forwarded.outputs });
            const b = await gpu.run({ algorithm, inputs: a.outputs! });
            const pipeline = await gpu.gpgpuPipeline({
                inputs: { patch: schema.patch },
                fields: { patch: b.outputs!.patch },
                async execute({ gpu, inputs }) {
                    const data = await gpu.mapRows({
                        inputs: [inputs.patch.data],
                        cols: 1,
                        body: 'return x0[1];',
                    });
                    return { outputs: { pixel: { type: 'scalar', data } } };
                },
            });
            const scalar = { h: inputs.h };
            const raw = await gpu.upload(new Float32Array([10, 1, 20, 2, 30, 3]), 2);
            await rejects(() => gpu.fit({ algorithm: supervised, inputs: scalar, target: raw }), /identified/);
            const labels = await gpu.uploadFields(
                { ...collection, features: collection.features.slice().reverse() },
                { target: { type: 'vector', length: 2 } },
            );
            const target = labels.target.data;
            const local = await gpu.fit({ algorithm: supervised, inputs: scalar, target });
            const prediction = await local.predictResult(scalar);
            await rejects(() => gpu.run({ algorithm, inputs: scalar }), /named inputs/);
            await rejects(() => gpu.run({ algorithm, inputs: { ...inputs, xy: inputs.h } }), /Incompatible/);
            await rejects(
                () => gpu.fit({ algorithm: supervised, inputs: scalar, target: inputs.h.data }),
                /target width/,
            );
            equal(gpu.readbacks.reads, 0);
            equal((await gpu.readFields({ patch: b.outputs!.patch })).patch, [[[2, 3]], [[2, 4]], [[2, 5]]]);
            equal(gpu.readbacks.reads, 1);
            equal((await gpu.readFields(pipeline.outputs)).pixel, [3, 4, 5]);
            const predictions = await gpu.readFieldsById(prediction.outputs!);
            equal(predictions.size, 3);
            for (const { autkId, properties } of ensureAutkIds(collection).features) {
                const h = properties!.h;
                equal(predictions.get(autkId)?.prediction, [10 + h, 1 + h]);
            }
            equal([...(await gpu.read(b.matrices!.transposed))], [1, 2, 3, -1, -2, -3]);
            const restored = await gpu.readFields(b.outputs!);
            equal(restored.location[0], { type: 'Point', coordinates: [3, 0, 10] });
            equal(restored.stamps, result.outputs!.stamps);
            equal(restored.empty, [[], [], []]);
        });
        return { passed: ['structured-fields', 'multiple-targets', 'selective-field-readback'] };
    } finally {
        unregisterAlgorithm(algorithm);
        unregisterAlgorithm(supervised);
    }
}

test('fields', gpuCase(runWebGpuCases));
