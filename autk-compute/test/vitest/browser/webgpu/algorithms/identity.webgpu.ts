import { allocateFeatureId, ensureAutkIds, indexFeatures } from '@urban-toolkit/autk-core';
import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
import { AutkComputeEngine, registerAlgorithm, unregisterAlgorithm } from '../../../../../src';

function sites() {
    const collection = ensureAutkIds({
        type: 'FeatureCollection' as const,
        features: [0, 1, 8, 10].map((x, i) => ({
            type: 'Feature' as const,
            autkId: [0, 11, 2 ** 40 + 3, 77][i],
            geometry: { type: 'Point' as const, coordinates: [x, 0] },
            properties: { source: Number(i === 0), height: [2, 4, 10, 12][i] },
        })),
    });
    const ids = collection.features.map((f) => f.autkId);
    const neighbors = new Map(ids.map((id, i) => [id, ids.filter((_, j) => Math.abs(i - j) === 1)]));
    return { collection, ids, neighbors };
}

const engine = new AutkComputeEngine();
test(
    'shortest paths use the graph submitted with the source flags',
    gpuCase(async () => {
        const { collection, ids } = sites();
        const neighbors = new Map(ids.map((id, i) => [id, i === 3 ? [] : [{ id: ids[i + 1], weight: [2, 1, 3][i] }]]));
        const pending = engine.run({
            algorithm: 'shortest-path',
            collection,
            attributes: ['source'],
            weights: { neighbors },
        });
        collection.features.reverse();
        const byId = indexFeatures((await pending).collection);
        expect(ids.map((id) => byId.get(id)?.properties?.compute.distance)).toEqual([0, 2, 3, 6]);
        expect(ids.map((id) => byId.get(id)?.properties?.compute.predecessor)).toEqual([
            ids[0],
            ids[0],
            ids[1],
            ids[2],
        ]);
        return { status: 'passed' };
    }),
);

for (const mode of ['supplied', 'nearest'] as const) {
    test(
        'Moran uses the submitted order for ' + mode + ' neighbors',
        gpuCase(async () => {
            const { collection, neighbors } = sites();
            const weights = mode === 'supplied' ? { neighbors, normalization: 'none' as const } : { k: 1 };
            const pending = engine.run({ algorithm: 'moran-i', collection, attributes: ['height'], weights });
            const [a, b, c, d] = collection.features;
            collection.features = [a, c, b, d];
            // Centered heights [-5,-3,3,5] give a sum of squares of 68.
            // The directed cross products sum to 42 for the chain and 60 for the two nearest pairs.
            expect((await pending).metrics.moranI).toBeCloseTo(mode === 'supplied' ? 28 / 68 : 60 / 68, 6);
            return { status: 'passed' };
        }),
    );
}

test(
    'pending results keep membership, IDs, coordinates, attributes and neighbors together',
    gpuCase(async () => {
        const { collection, ids, neighbors } = sites();
        const pending = engine.run({
            algorithm: 'moran-i',
            collection,
            attributes: ['height'],
            weights: { neighbors, normalization: 'none' },
        });
        collection.features.pop();
        collection.features[0].geometry.coordinates[0] = 999;
        collection.features[0].properties.height = 100;
        collection.features[0].autkId = ids[1];
        neighbors.get(ids[0])!.length = 0;
        const result = await pending;
        expect(result.metrics.moranI).toBeCloseTo(28 / 68, 6);
        const byId = indexFeatures(result.collection);
        expect(byId.size).toBe(4);
        expect(byId.get(ids[0])?.geometry?.coordinates).toEqual([0, 0]);
        expect(byId.get(ids[0])?.properties?.height).toBe(2);
        return { status: 'passed' };
    }),
);

test(
    'external algorithms follow predecessor references without a readback or a positional join',
    gpuCase(async () => {
        const algorithm = 'external-predecessor';
        registerAlgorithm({
            name: algorithm,
            supportsFit: false,
            featureReferences: ['predecessor'],
            async execute({ gpu, input, weights }) {
                if (!weights) throw new Error('Missing graph');
                const { predecessor, distance } = await gpu.shortestPaths(input, weights);
                const reads = gpu.readbacks.reads;
                const output = await gpu.gatherFeatures(distance, predecessor, { missing: -1 });
                expect(gpu.readbacks.reads).toBe(reads);
                return { output, references: { predecessor } };
            },
        });
        try {
            const { collection, ids } = sites();
            const [a, b, c, d] = ids;
            const neighbors = new Map([
                [a, [b]],
                [b, [c]],
                [c, []],
                [d, []],
            ]);
            const expected = new Map([
                [a, a],
                [b, a],
                [c, b],
                [d, null],
            ]);
            for (const features of [collection.features, [...collection.features].reverse()]) {
                const result = await engine.run({
                    algorithm,
                    attributes: ['source'],
                    resultField: 'via',
                    collection: { ...collection, features },
                    weights: { neighbors },
                });
                expect(result.references?.predecessor).toEqual(expected);
                for (const feature of result.collection.features) {
                    expect(feature.properties?.compute.predecessor).toBe(expected.get(feature.autkId));
                }
                const resultById = indexFeatures(result.collection);
                expect(ids.map((id) => resultById.get(id)?.properties?.compute.via)).toEqual([0, 0, 1, -1]);
            }
        } finally {
            unregisterAlgorithm(algorithm);
        }
        return { status: 'passed' };
    }),
);

test(
    'custom neighbor choices and shortest path ties use the full ID, including zero',
    gpuCase(async () => {
        const { collection, ids } = sites();
        const [a, b, c, d] = ids;
        const neighbors = new Map([
            [a, [c, b]],
            [b, [d]],
            [c, [d]],
            [d, []],
        ]);
        const algorithm = 'external-minimum-neighbor';
        registerAlgorithm({
            name: algorithm,
            supportsFit: false,
            featureReferences: ['best'],
            async execute({ gpu, input, weights }) {
                if (!weights) throw new Error('Missing graph');
                const best = await gpu.selectNeighbor(input, weights, 'min');
                return { output: await gpu.gatherFeatures(input, best), references: { best } };
            },
        });
        try {
            for (const features of [collection.features, [...collection.features].reverse()]) {
                const params = {
                    attributes: ['source'],
                    collection: { ...collection, features },
                    weights: { neighbors },
                };
                const shortest = await engine.run({ ...params, algorithm: 'shortest-path' });
                expect(shortest.references?.predecessor.get(d)).toBe(b);
                const result = await engine.run({ ...params, algorithm });
                expect(result.references?.best).toEqual(
                    new Map([
                        [a, b],
                        [b, d],
                        [c, d],
                        [d, null],
                    ]),
                );
                const nearest = await engine.run({ ...params, algorithm, weights: { k: 1 } });
                expect(nearest.references?.best).toEqual(
                    new Map([
                        [a, b],
                        [b, a],
                        [c, d],
                        [d, c],
                    ]),
                );
            }
            await engine.workspace(async (gpu) => {
                const input = (await gpu.uploadFields(collection, { source: { type: 'scalar' } })).source.data;
                const reversed = { ...collection, features: collection.features.slice().reverse() };
                const graph = await gpu.spatialWeights({ collection: reversed, neighbors });
                expect(graph).not.toHaveProperty('indices');
                expect(graph).not.toHaveProperty('offsets');
                const heights = await gpu.uploadFields(reversed, { height: { type: 'scalar' } });
                const score = await gpu.mapFeatures([input, heights.height.data], 'return x0 + x1;');
                const device = await gpu.run({ algorithm, input, weights: graph });
                const values = await gpu.gatherFeatures(input, device.references!.best, { missing: -5 });
                expect(gpu.readbacks.reads).toBe(0);
                expect(await gpu.readById(score)).toEqual(new Map([[a, 3], [b, 4], [c, 10], [d, 12]]));
                expect(await gpu.readById(values)).toEqual(new Map([[a, 0], [b, 0], [c, 0], [d, -5]]));
                expect(await gpu.readReferences(device.references!.best)).toEqual(
                    new Map([[a, b], [b, d], [c, d], [d, null]]),
                );
                const raw = await gpu.upload([1, 0, 0, 0]);
                await expect(gpu.gatherFeatures(raw, device.references!.best)).rejects.toThrow(/identif/i);
                await expect(gpu.selectNeighbor(raw, graph, 'min')).rejects.toThrow(/identif/i);
                const unrelated = structuredClone(collection);
                unrelated.features[0].autkId = allocateFeatureId();
                const other = await gpu.uploadFields(unrelated, { source: { type: 'scalar' } });
                await expect(gpu.gatherFeatures(other.source.data, device.references!.best)).rejects.toThrow(/feature/i);
            });
        } finally {
            unregisterAlgorithm(algorithm);
        }
        return { status: 'passed' };
    }),
);

test(
    'structured GPGPU binds fields before workspace acquisition',
    gpuCase(async () => {
        const { collection, ids } = sites();
        const pending = engine.gpgpuPipeline({
            collection,
            inputs: { height: { type: 'scalar' } },
            async execute({ inputs }) {
                return { outputs: { originalHeight: inputs.height } };
            },
        });
        collection.features.reverse();
        collection.features[0].properties.height = -1000;
        const result = indexFeatures(await pending);
        expect(ids.map((id) => result.get(id)?.properties?.compute.originalHeight)).toEqual([2, 4, 10, 12]);
        expect(result.get(ids[3])?.properties?.height).toBe(12);
        return { status: 'passed' };
    }),
);

test(
    'references follow an independently ordered graph through execution and model replay',
    gpuCase(async () => {
        const { collection, ids, neighbors } = sites();
        const [a, b, c, d] = ids;
        const reversed = { ...collection, features: collection.features.slice().sort((u, v) => v.autkId - u.autkId) };
        const algorithm = 'external-reversed-graph';
        registerAlgorithm({
            name: algorithm,
            featureReferences: ['best'],
            independentPredictions: true,
            async execute({ gpu, input }) {
                const graph = await gpu.spatialWeights({ collection: reversed, neighbors });
                const best = await gpu.selectNeighbor(input, graph, 'max');
                return { output: await gpu.gatherFeatures(input, best), references: { best }, model: { scale: [1] } };
            },
        });
        try {
            const result = await engine.run({ collection, algorithm, attributes: ['height'] });
            const expected = new Map([[a, b], [b, c], [c, d], [d, c]]);
            expect(result.references?.best).toEqual(expected);
            const replay = await result.model!.predictResult(collection);
            expect(replay.references?.best).toEqual(expected);
            for (const feature of replay.collection.features)
                expect(feature.properties?.compute.best).toBe(expected.get(feature.autkId));
            await expect(result.model!.predictResult(collection, { batchSize: 2 })).rejects.toThrow(/batching/i);
        } finally {
            unregisterAlgorithm(algorithm);
        }
        return { status: 'passed' };
    }),
);

test(
    'structured fields keep IDs across dense, ragged and geometry inputs',
    gpuCase(async () => {
        const { collection, ids } = sites();
        const sequences = {
            ...collection,
            features: collection.features.map(feature => ({
                ...feature, properties: { samples: [feature.properties.height, 0] },
            })),
        };
        await engine.workspace(async gpu => {
            const packed = await gpu.uploadFields(sequences, {
                samples: { type: 'sequence' }, shape: { type: 'geometry' },
            });
            const fields = await gpu.uploadFields(
                { ...collection, features: collection.features.slice().reverse() },
                { height: { type: 'scalar' } },
            );
            const pending = gpu.readFieldsById({ ...packed, ...fields });
            sequences.features.reverse();
            const result = await pending;
            for (const feature of collection.features) {
                const height = feature.properties.height;
                expect(result.get(feature.autkId)).toEqual({ samples: [height, 0], shape: feature.geometry, height });
            }
            expect(result.size).toBe(ids.length);
            const raw = await gpu.upload([1, 2, 3, 4]);
            await expect(gpu.readFieldsById({ ...fields, raw: { type: 'scalar', data: raw } })).rejects.toThrow(/identified/);
        });
        return { status: 'passed' };
    }),
);

test(
    'anonymous row permutations cannot become identified outputs during execution or replay',
    gpuCase(async () => {
        const { collection } = sites();
        collection.features.reverse();
        const algorithm = 'untracked-sort';
        registerAlgorithm({
            name: algorithm,
            independentPredictions: true,
            async execute({ gpu, input, requested, parameters }) {
                if (!requested?.output) return { model: { scale: [1] } };
                const output = await gpu.sort(input);
                return parameters.structured
                    ? { outputs: { sorted: { type: 'scalar', data: output } } }
                    : { output };
            },
        });
        try {
            const params = { algorithm, attributes: ['height'], collection };
            await expect(engine.run(params)).rejects.toThrow(/identif|provenance/i);
            await expect(engine.run({ ...params, parameters: { structured: true } })).rejects.toThrow(/identif|provenance/i);
            const pipeline = engine.pipeline([{ algorithm: 'standardize' }, { algorithm }]);
            const trained = await pipeline.fit(params);
            await expect(trained.predict(collection)).rejects.toThrow(/identif|provenance/i);
            const model = await engine.fit(params);
            await expect(model.predict(collection)).rejects.toThrow(/identif|provenance/i);
            await expect(model.predict(collection, { batchSize: 2 })).rejects.toThrow(/identif|provenance/i);
            await expect(engine.gpgpuPipeline({
                collection, inputs: { height: { type: 'scalar' } },
                async execute({ gpu, inputs }) {
                    return { outputs: { sorted: { type: 'scalar', data: await gpu.sort(inputs.height.data) } } };
                },
            })).rejects.toThrow(/identif|provenance/i);
            await engine.workspace(async gpu => {
                const fields = await gpu.uploadFields(collection, { height: { type: 'scalar' } });
                const input = fields.height.data;
                await expect(gpu.run({ algorithm, input })).rejects.toThrow(/identif|provenance/i);
                await expect(model.predictGpu(gpu, input)).rejects.toThrow(/identif|provenance/i);
                const raw = await gpu.run({ algorithm, input: await gpu.upload([3, 2, 1]) });
                expect(Array.from(await gpu.read(raw.output!))).toEqual([1, 2, 3]);
            });
        } finally {
            unregisterAlgorithm(algorithm);
        }
        return { status: 'passed' };
    }),
);

test(
    'feature results align by ID and GPU passes cannot overwrite their values or layout',
    gpuCase(async () => {
        const { collection } = sites();
        const reversed = { ...collection, features: collection.features.slice().reverse() };
        const algorithm = 'identified-reversal';
        registerAlgorithm({
            name: algorithm,
            outputWidth: 1,
            async execute({ gpu, input }) {
                const { height } = await gpu.uploadFields(reversed, { height: { type: 'scalar' } });
                const doubled = await gpu.mapRows({ inputs: [height.data, input], cols: 1, body: 'return x0[0]+x1[0];' });
                return { output: height.data, outputs: { doubled: { type: 'scalar', data: doubled } } };
            },
        });
        try {
            const result = await engine.run({ algorithm, attributes: ['height'], outputColumns: ['original'], collection });
            for (const feature of result.collection.features) {
                const { height, compute } = feature.properties!;
                expect(compute.original).toBe(height);
                expect(compute.doubled).toBe(height * 2);
            }
        } finally {
            unregisterAlgorithm(algorithm);
        }
        await engine.workspace(async gpu => {
            const fields = await gpu.uploadFields(collection, {
                height: { type: 'scalar' }, geometry: { type: 'geometry' },
            });
            const values = fields.height.data;
            const shader = `
                @group(0) @binding(0) var<storage,read_write> x:array<f32>;
                @compute @workgroup_size(1) fn main(){ x[0]=x[1]; }`;
            const raw = await gpu.upload([0, 1]);
            await gpu.pass({ shader, bindings: [raw], workgroups: 1 });
            expect([...await gpu.read(raw)]).toEqual([1, 1]);
            await expect(gpu.pass({ shader, bindings: [values], workgroups: 1 })).rejects.toThrow();
            await expect(gpu.scatter({
                inputs: [], outputs: [fields.geometry.topology], rows: 1, body: 'atomicStore(&out0[0],0u);',
            })).rejects.toThrow(/read-only/);
            const copy = await gpu.dispatch({
                shader: `
                    @group(0) @binding(0) var<storage,read> x:array<f32>;
                    @group(0) @binding(1) var<storage,read_write> dst:array<f32>;
                    @compute @workgroup_size(1) fn main(){dst[0]=x[0];}`,
                inputs: [values], workgroups: 1, rows: 1, cols: 1,
            });
            expect([...await gpu.read(copy)]).toEqual([2]);
            await expect(gpu.readById(copy)).rejects.toThrow(/identified/);
            await expect(gpu.mapRows({ inputs: [values], constants: [values], cols: 1, body: 'return c0[0];' }))
                .rejects.toThrow(/identified/);
            expect((await gpu.readById(values)).get(collection.features[0].autkId)).toBe(2);
        });
        return { status: 'passed' };
    }),
);
