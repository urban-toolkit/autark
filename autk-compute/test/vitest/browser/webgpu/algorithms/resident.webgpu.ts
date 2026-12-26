import { rejects } from '../../../../fixtures/assertions';
import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
import { verifyLifecycle } from './lifecycle';
import {
    AutkComputeEngine,
    ComputeRender,
    registerAlgorithm,
    unregisterAlgorithm,
    type GpuMatrix,
    type RenderPipelineParams,
} from '../../../../../src';
import type { FeatureCollection } from 'geojson';

function equal(actual: unknown, expected: unknown) {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(JSON.stringify({ actual, expected }));
}

function close(actual: ArrayLike<number>, expected: number[]) {
    equal(actual.length, expected.length);
    expected.forEach((x, i) => {
        if (!(Math.abs(x - actual[i]) < 1e-5)) throw new Error(JSON.stringify({ i, x, actual: actual[i] }));
    });
}


const engine = new AutkComputeEngine();
const collection: FeatureCollection<null> = {
    type: 'FeatureCollection',
    features: [2, 4, 10, 12].map((h, i) => ({
        type: 'Feature',
        geometry: null,
        properties: { h, g: i % 2, y: 3 * h + 1 },
    })),
};
const base = { collection, attributes: ['h'] };
const feature = { collection, variableMapping: { h: 'h' }, uniforms: { factor: 2 }, wgslBody: 'return h * factor;' };

async function compareRender(reads: number[]) {
    const params: RenderPipelineParams = {
        layers: [
            {
                id: 'ground',
                type: 'polygons',
                collection: {
                    type: 'FeatureCollection',
                    features: [
                        {
                            type: 'Feature',
                            properties: {},
                            geometry: {
                                type: 'Polygon',
                                coordinates: [
                                    [
                                        [-5, -5],
                                        [5, -5],
                                        [5, 5],
                                        [-5, 5],
                                        [-5, -5],
                                    ],
                                ],
                            },
                        },
                    ],
                },
            },
        ],
        viewpoints: {
            collection: {
                type: 'FeatureCollection',
                features: [0, 100].map((x) => ({
                    type: 'Feature',
                    autkId: x === 0 ? 2 ** 42 + 7 : 0,
                    properties: {},
                    geometry: { type: 'Point', coordinates: [x, 0, 20] },
                })),
            },
            sampling: { directions: 3, pitchDeg: -90 },
        },
        coordinateOrigin: [0, 0],
        tileSize: 32,
        aggregation: { type: 'classes', includeBackground: true },
    };
    const render = new ComputeRender();
    // Split a single viewpoint across batches to exercise persistent counters.
    Object.defineProperty(render, 'computeMaxBatchSize', { value: () => 2 });
    for (const type of ['classes', 'objects'] as const) {
        if (type === 'objects') params.aggregation = { type, coverage: 'tile-pixels' };
        const host = await engine.renderPipeline(params);
        const split = await render.run(params);
        const byId = new Map(split.features.map(f => [f.autkId, f.properties!.compute.render]));
        expect(byId.size).toBe(host.features.length);
        for (const feature of host.features) {
            expect(byId.get(feature.autkId)).toEqual(feature.properties!.compute.render);
        }
        await engine.workspace(async (gpu) => {
            const start = reads.length;
            const result = await render.runGpu(gpu, params);
            const single = await gpu.renderPipeline(params);
            result.collection.features.reverse();
            expect(result).not.toHaveProperty('output');
            expect(result).not.toHaveProperty('columns');
            expect(result.sampleCounts).toEqual(new Map([[2 ** 42 + 7, 3], [0, 3]]));
            const values = type === 'classes'
                ? await result.classShare('polygons')
                : await result.objectMetric(result.objects[0]);
            const scaled = await gpu.run({ algorithm: 'standardize', input: values });
            equal(reads.length, start);
            const device = await gpu.readById(values);
            const standard = await gpu.readById(scaled.output!);
            for (const feature of host.features) {
                const metrics = feature.properties!.compute.render;
                expect(standard.get(feature.autkId)).toBe(feature.autkId === 0 ? -1 : 1);
                if (type === 'classes') {
                    expect(device.get(feature.autkId)).toBe(metrics.classes.polygons);
                } else {
                    const [object] = result.objects;
                    expect(object.layerId).toBe('ground');
                    const visible = Object.values<{ autkId: number; sampleRatio: number }>(metrics.objects)
                        .find(item => item.autkId === object.autkId);
                    expect(device.get(feature.autkId)).toBe(visible?.sampleRatio ?? 0);
                }
            }
            if (type === 'objects') {
                const [object] = result.objects;
                equal(single.objects, result.objects);
                expect(await gpu.readById(await result.objectMetric(object, 'coverage')))
                    .toEqual(new Map([[2 ** 42 + 7, 1 / 16], [0, 0]]));
                expect(await gpu.readById(await single.objectMetric(object, 'visiblePixels')))
                    .toEqual(new Map([[2 ** 42 + 7, 192], [0, 0]]));
                await rejects(() => single.objectMetric({ ...object, layerId: 'unknown' }), /Unknown/);
            } else {
                equal(result.classes, ['polygons', 'background']);
                const background = await single.classShare('background');
                const total = await gpu.mapFeatures([values, background], 'return x0 + x1;');
                expect(await gpu.readById(total)).toEqual(new Map([[2 ** 42 + 7, 1], [0, 1]]));
                await rejects(() => result.classShare('unknown'), /Unknown/);
            }
            result.dispose();
            single.dispose();
            expect(await gpu.readById(values)).toEqual(device);
        });
    }
}

async function verify(reads: number[]) {
    const knnStart = reads.length;
    const local = await engine.fit({ ...base, algorithm: 'knn-regression', target: 'y', parameters: { k: 2 } });
    equal(local.data.samples, [2, 4, 10, 12]);
    equal(local.data.targets, [7, 13, 31, 37]);
    equal(reads.length, knnStart);
    // Raw matrices remain writable. A feature input cannot be changed through a borrowed binding.
    registerAlgorithm({
        name: 'test-shift-training',
        outputWidth: 1,
        async execute({ gpu, input }) {
            await gpu.pass({
                bindings: [input],
                writable: [input],
                workgroups: 1,
                shader: `
                @group(0) @binding(0) var<storage,read_write> x:array<f32>;
                @compute @workgroup_size(1) fn main(){x[0]+=1.0;}`,
            });
            return { output: input, model: { samples: input } };
        },
    });
    try {
        await rejects(() => engine.fit({ ...base, algorithm: 'test-shift-training' }), /read-only/);
        await engine.workspace(async gpu => {
            const input = await gpu.upload([2, 4, 10, 12]);
            const changed = await gpu.fit({ algorithm: 'test-shift-training', input });
            equal(Array.from(await gpu.read(changed.data.samples)), [3, 4, 10, 12]);
        });
    } finally {
        unregisterAlgorithm('test-shift-training');
    }
    const fitStart = reads.length;
    const portable = await engine.fit({ ...base, algorithm: 'standardize' });
    equal(reads.slice(fitStart), [8, 4]);
    const host = await portable.transform(collection);
    const z = host.features.map((f) => f.properties!.compute.h_z);
    const hostClusters = await engine.run({
        ...base,
        collection: host,
        attributes: ['compute.h_z'],
        algorithm: 'kmeans',
    });
    const labels = hostClusters.collection.features.map((f) => f.properties!.compute.kmeans);
    const regression = await engine.run({ ...base, target: 'y', algorithm: 'linear-regression' });
    const totals = await engine.workspace(async (gpu) => {
        const start = reads.length;
        const values = await gpu.gpgpuPipeline({ ...feature, wgslBody: 'return h;' });
        const input = values.output;
        const stats = await gpu.run({ algorithm: 'descriptive-statistics', input });
        const scaled = await gpu.run({ algorithm: 'standardize', input });
        const scaler = await gpu.fit({ algorithm: 'standardize', input });
        const again = await scaler.transform(input);
        equal(reads.length, start);
        const clusters = await gpu.run({ algorithm: 'kmeans', input: scaled.output!, metrics: true, model: true });
        equal(reads.slice(start), Array(Math.ceil(Number(hostClusters.metrics.iterations) / 4)).fill(4));
        equal(clusters.metrics!.iterations, hostClusters.metrics.iterations);
        equal(clusters.metrics!.converged, true);
        const beforeLabels = gpu.readbacks;
        equal([...(await gpu.read(clusters.output!))], labels);
        equal(gpu.readbacks.bytesRead - beforeLabels.bytesRead, 16);
        close(await gpu.read(clusters.model!.centroids), hostClusters.model!.toJSON().data.centroids);
        close(await gpu.read(clusters.metrics!.inertia as GpuMatrix), [Number(hostClusters.metrics.inertia)]);
        close(await gpu.read(again), z);
        close(await gpu.read(stats.summary!.variance), [17]);
        close(await gpu.read(stats.summary!.mean), [7]);
        close(await gpu.read(scaled.output!), z);
        equal(scaled.model, undefined);
        const km = await gpu.fit({ algorithm: 'kmeans', input: scaled.output! });
        const prediction = await km.predict(scaled.output!);
        equal([...(await gpu.read(prediction))], labels);
        const target = (await gpu.uploadFields(
            { ...collection, features: collection.features.slice().reverse() },
            { y: { type: 'scalar' } },
        )).y.data;
        const rankStart = reads.length;
        const line = await gpu.fit({ algorithm: 'linear-regression', input, target });
        const next = await line.predict(input);
        equal(reads.slice(rankStart), [4]);
        close(await gpu.read(next), [7, 13, 31, 37]);
        close(await gpu.read(line.data.intercept), regression.model!.toJSON().data.intercept);
        close(await gpu.read(line.data.coefficients), [3]);
        const scored = await gpu.run({ algorithm: 'linear-regression', input, target, metrics: true });
        close(await gpu.read(scored.metrics!.rSquared as GpuMatrix), [1]);
        close(await gpu.read(scored.metrics!.rmse as GpuMatrix), [0]);
        const multi = { ...feature, outputColumns: ['v', 'twice'], wgslBody: 'return OutputArray(h,h*factor);' };
        for (const opts of [
            multi,
            { ...multi, scope: { type: 'group' as const, groupBy: 'g' }, reduction: 'sum' as const },
        ]) {
            const initial = reads.length;
            const result = await gpu.gpgpuPipeline(opts);
            equal(reads.length, initial);
            const cpu = 'scope' in opts ? await engine.gpgpuPipeline(opts) : await engine.gpgpuPipeline(opts);
            equal(result.columns, opts.outputColumns);
            equal(
                result.collection.features.map((f) => f.properties!.g),
                cpu.features.map((f) => f.properties!.g),
            );
            close(
                await gpu.read(result.output),
                cpu.features.flatMap((f) => [f.properties!.compute.v, f.properties!.compute.twice]),
            );
        }
        const compact = await gpu.upload(new Float32Array([10_000_000, 10_000_001]));
        const centered = await gpu.fit({ algorithm: 'standardize', input: compact });
        close(await gpu.read(await centered.transform(compact)), [-1, 1]);
        await rejects(() => gpu.run({ algorithm: 'standardize', input: clusters.output! }), /f32/);
        await rejects(() => gpu.run({ algorithm: 'linear-regression', input }), /target/);
        await rejects(() => gpu.fit({ algorithm: 'descriptive-statistics', input }), /reusable/);
        await rejects(() => gpu.fit({ algorithm: 'linear-regression', input, target: compact }), /target/);
        await rejects(() => gpu.run({ algorithm: 'unknown', input }), /Unknown/);
        await rejects(() => engine.workspace((other) => other.run({ algorithm: 'standardize', input })), /foreign/);
        gpu.release(input);
        await rejects(() => gpu.run({ algorithm: 'standardize', input }), /Released/);
        return beforeLabels;
    });

    registerAlgorithm({
        name: 'resident-center',
        inputs: ['x'],
        outputWidth: 1,
        async execute({ gpu, input, fitted, gpuFitted }) {
            const mean =
                gpuFitted?.mean ??
                (fitted ? await gpu.upload(Float32Array.from(fitted.mean)) : await gpu.reduce(input, 'mean'));
            const output = await gpu.mapRows({
                inputs: [input],
                constants: [mean],
                cols: 1,
                body: 'return x0[col]-c0[0];',
            });
            return { output, model: { mean } };
        },
    });
    try {
        const custom = await engine.fit({ ...base, algorithm: 'resident-center' });
        equal(custom.toJSON().data.mean, [7]);
        await engine.workspace(async (gpu) => {
            const start = reads.length;
            const input = await gpu.upload(new Float32Array([2, 4, 10, 12]));
            const model = await gpu.fit({ algorithm: 'resident-center', input });
            const transformed = await model.transform(await gpu.upload(new Float32Array([6])));
            equal(reads.length, start);
            close(await gpu.read(transformed), [-1]);
        });
    } finally {
        unregisterAlgorithm('resident-center');
    }
    registerAlgorithm({
        name: 'invalid-width',
        outputWidth: 1,
        async execute({ gpu, input }) {
            return { output: await gpu.zeros(input.rows, 2) };
        },
    });
    try {
        const start = reads.length;
        await rejects(() => engine.run({ ...base, algorithm: 'invalid-width' }), /result columns/);
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload(new Float32Array([2, 4, 10, 12]));
            await rejects(() => gpu.run({ algorithm: 'invalid-width', input }), /result columns/);
        });
        equal(reads.length, start);
    } finally {
        unregisterAlgorithm('invalid-width');
    }
    // Older extensions return JS arrays and receive exactly those values for inference.
    registerAlgorithm({
        name: 'legacy-offset',
        outputWidth: 1,
        async execute({ gpu, input, fitted }) {
            const model = fitted ?? { offset: [2] };
            const output = await gpu.mapRows({
                inputs: [input],
                cols: 1,
                body: `return x0[col] + ${model.offset[0]}.0;`,
            });
            return { output, model };
        },
    });
    try {
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload(new Float32Array([2, 3]));
            const model = await gpu.fit({ algorithm: 'legacy-offset', input });
            close(await gpu.read(await model.predict(input)), [4, 5]);
            close(await gpu.read(model.data.offset), [2]);
        });
    } finally {
        unregisterAlgorithm('legacy-offset');
    }
    // A failed extension must release its scratch space and leave sibling calls and parent inputs valid.
    let scratch: GpuMatrix | undefined;
    registerAlgorithm({
        name: 'resident-failure',
        async execute({ gpu, input }) {
            scratch = await gpu.zeros(3);
            gpu.release(input);
            return { output: scratch };
        },
    });
    try {
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload(new Float32Array([1, 2, 3]));
            const [, sibling] = await Promise.all([
                rejects(() => gpu.run({ algorithm: 'resident-failure', input }), /borrowed/),
                gpu.run({ algorithm: 'standardize', input }),
            ]);
            await rejects(() => gpu.read(scratch!), /foreign/);
            close(await gpu.read(input), [1, 2, 3]);
            close(await gpu.read(sibling.output!), [-Math.sqrt(1.5), 0, Math.sqrt(1.5)]);
        });
    } finally {
        unregisterAlgorithm('resident-failure');
    }
    return { beforeLabels: totals, resident: true };
}

async function countReads(check: (reads: number[]) => Promise<unknown>) {
    // Count actual staging maps, including any reads outside GpuWorkspace.read.
    const reads: number[] = [];
    const original = GPUBuffer.prototype.mapAsync;
    GPUBuffer.prototype.mapAsync = function (mode, offset, size) {
        if (mode === GPUMapMode.READ) reads.push(size ?? this.size - (offset ?? 0));
        return original.call(this, mode, offset, size);
    };
    try {
        const result = await check(reads);
        return result ?? { reads };
    } finally {
        GPUBuffer.prototype.mapAsync = original;
    }
}

test('resident algorithm buffers and readbacks', gpuCase(() => countReads(verify)));
test('resident render readbacks', gpuCase(() => countReads(compareRender)));
test('resident model lifecycle and field pipelines', gpuCase(() => countReads(verifyLifecycle)));
