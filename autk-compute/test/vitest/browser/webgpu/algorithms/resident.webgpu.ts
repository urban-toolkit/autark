import { rejects } from '../../../../fixtures/assertions';
import { test } from 'vitest';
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
        const expected = host.features.map((f) => f.properties!.compute.render);
        await engine.workspace(async (gpu) => {
            const start = reads.length;
            const result = await render.runGpu(gpu, params);
            const single = await gpu.renderPipeline(params);
            const scaled = await gpu.run({ algorithm: 'standardize', input: result.output });
            equal(reads.length, start);
            equal([...result.sampleCounts], [3, 3]);
            if (type === 'objects') {
                const metric = expected[0].objects[result.columns[0]];
                equal(result.objects, [{ layerId: 'ground', autkId: metric.autkId, objectId: String(metric.autkId) }]);
                equal(single.objects, result.objects);
            } else {
                equal(result.objects, undefined);
            }
            const values = expected.flatMap((r) =>
                result.columns.map((key) => (type === 'classes' ? r.classes[key] : (r.objects[key]?.sampleRatio ?? 0))),
            );
            close(await gpu.read(result.output), values);
            close(await gpu.read(single.output), values);
            if (type === 'objects') {
                close(await gpu.read(result.coverage!), [1 / 16, 0]);
                close(await gpu.read(result.visiblePixels!), [192, 0]);
                close(await gpu.read(scaled.output!), [1, -1]);
            } else {
                equal(result.columns, ['polygons', 'background']);
                close(await gpu.read(scaled.output!), [1, -1, -1, 1]);
            }
        });
    }
}

async function verify(reads: number[]) {
    const knnStart = reads.length;
    const local = await engine.fit({ ...base, algorithm: 'knn-regression', target: 'y', parameters: { k: 2 } });
    equal(local.data.samples, [2, 4, 10, 12]);
    equal(local.data.targets, [7, 13, 31, 37]);
    equal(reads.length, knnStart);
    // A kernel can change a borrowed binding. Model export must then use its current data.
    registerAlgorithm({
        name: 'test-shift-training',
        outputWidth: 1,
        async execute({ gpu, input }) {
            await gpu.pass({
                bindings: [input],
                workgroups: 1,
                shader: `
                @group(0) @binding(0) var<storage,read_write> x:array<f32>;
                @compute @workgroup_size(1) fn main(){x[0]+=1.0;}`,
            });
            return { output: input, model: { samples: input } };
        },
    });
    try {
        const changed = await engine.fit({ ...base, algorithm: 'test-shift-training' });
        equal(changed.data.samples, [3, 4, 10, 12]);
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
        const target = await gpu.upload(new Float32Array([7, 13, 31, 37]));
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
            const output = await gpu.map({
                inputs: [input, mean],
                rows: input.rows,
                cols: 1,
                body: 'return x0[i]-x1[0];',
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
            const output = await gpu.map({
                inputs: [input],
                rows: input.rows,
                cols: 1,
                body: `return x0[i] + ${model.offset[0]}.0;`,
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
