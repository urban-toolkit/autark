import { describe, expect, it } from 'vitest';
import { type AlgorithmParameters, type PortableValue, AutkComputeEngine, ComputeModel, ComputePipelineModel, registerAlgorithm, unregisterAlgorithm } from '../../../../../src';

const engine = new AutkComputeEngine();
const scale = {
    algorithm: 'standardize',
    version: 1,
    parameters: {},
    attributes: ['x', 'y'],
    columns: ['a', 'b'],
    data: { mean: [2, 3], scale: [1, 2] },
};
const clusters = {
    algorithm: 'kmeans',
    version: 1,
    parameters: { k: 2 },
    attributes: ['a', 'b'],
    columns: ['cluster'],
    data: { centroids: [1, 2, 3, 4] },
};

describe('portable model lifecycle', () => {
    it('retains the numeric snapshot format and validates options before replay', () => {
        const model = ComputeModel.fromJSON(scale);
        expect(model.toJSON()).toEqual(scale);
        expect(() => ComputeModel.fromJSON({ ...scale, data: { mean: 'ab', scale: [1, 1] } })).toThrow(/model/);
        const invalid: AlgorithmParameters[] = [{ k: '2' }, { tolerance: false }, { tolerance: Infinity }, { seed: null }];
        for (const bad of invalid)
            expect(() => ComputeModel.fromJSON({ ...clusters, parameters: bad })).toThrow();
    });
    it('checks the entire JSON tree and copies nested state and parameters', () => {
        const name = 'tree-options';
        registerAlgorithm({
            name,
            modelFormat: 'structured',
            validateParameters(p) {
                if (p.distance !== 'L1') throw new Error('Invalid distance.');
            },
            async execute() {
                return {};
            },
        });
        try {
            const snapshot = {
                ...scale,
                algorithm: name,
                parameters: { distance: 'L1', normalize: true, options: { weights: [2, 3] } },
                data: {
                    classes: ['low', 'high'],
                    tree: { left: { value: 0 }, right: null },
                    tensor: { type: 'tensor', shape: [1, 2], data: [1, 2] },
                },
            };
            const model = ComputeModel.fromJSON(snapshot);
            const original = structuredClone(snapshot);
            snapshot.parameters.options.weights[0] = 999;
            snapshot.data.tree.left.value = 10;
            const exported = model.toJSON();
            (exported.data.classes as string[])[0] = 'bad';
            expect(model.toJSON()).toEqual(original);
            expect(() => ComputeModel.fromJSON({ ...snapshot, parameters: { distance: 'other' } })).toThrow(/distance/);
            const cycle: Record<string, unknown> = {};
            cycle.self = cycle;
            for (const v of [
                cycle,
                Infinity,
                undefined,
                () => 1,
                1n,
                new Date(),
                new Float32Array([1]),
                Array(2),
                NaN,
            ]) {
                expect(() =>
                    ComputeModel.fromJSON({
                        ...snapshot,
                        parameters: { ...snapshot.parameters, options: { v } },
                    } as never),
                ).toThrow(/parameters/);
                expect(() => ComputeModel.fromJSON({ ...snapshot, data: { tree: { v } } } as never)).toThrow(/model/);
            }
            const malformed: PortableValue[] = [
                { type: 'tensor', shape: [1, 3], data: [1, 2] },
                { type: 'tensor', shape: [], data: [1] },
                { type: 'matrix', rows: 1, cols: 1, kind: 'u32', data: [-1] },
                { type: 'matrix', rows: 1, cols: 1, data: [1e45] },
                { type: 'matrix', rows: 1, cols: 1, data: ['x'] },
            ];
            for (const v of malformed)
                expect(() => ComputeModel.fromJSON({ ...snapshot, data: { v } })).toThrow(/matrix or tensor/);
        } finally {
            unregisterAlgorithm(name);
        }
    });
    it('rejects unsupported phases, changed versions and broken column connections', () => {
        expect(() => engine.pipeline([])).toThrow(/stage/);
        expect(() => engine.pipeline([{ algorithm: 'absent' }])).toThrow(/Unknown/);
        expect(() => engine.pipeline([{ algorithm: 'descriptive-statistics' }])).toThrow(/reusable/);
        expect(() => engine.pipeline([{ algorithm: 'linear-regression' }, { algorithm: 'kmeans' }])).toThrow(/target/);
        const snapshot = { version: 1 as const, steps: [scale, clusters] };
        const model = ComputePipelineModel.fromJSON(snapshot);
        expect(model.toJSON()).toEqual(snapshot);
        expect(() => ComputePipelineModel.fromJSON({ ...snapshot, version: 2 } as never)).toThrow(/version/);
        expect(() => ComputePipelineModel.fromJSON({ ...snapshot, steps: [] })).toThrow(/stage/);
        expect(() =>
            ComputePipelineModel.fromJSON({ ...snapshot, steps: [scale, { ...clusters, attributes: ['b', 'a'] }] }),
        ).toThrow(/bindings/);
        expect(() =>
            ComputePipelineModel.fromJSON({ ...snapshot, steps: [{ ...scale, version: 2 }, clusters] }),
        ).toThrow(/version/);
        expect(() =>
            ComputePipelineModel.fromJSON({ ...snapshot, steps: [scale, { ...clusters, data: { centroids: [1] } }] }),
        ).toThrow(/centroid/);
    });
});
