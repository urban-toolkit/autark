import { describe, it, expect } from 'vitest';
import {
    AutkComputeEngine,
    ComputeModel,
    registeredAlgorithm,
    hasRegisteredAlgorithm,
    registerAlgorithm,
    unregisterAlgorithm,
    checkAlgorithm,
} from '../../../../../src';
import { rows } from '../../../../fixtures/rows';

describe('algorithm extension contract', () => {
    it.each([
        ['name', '2bad', /algorithm name/],
        ['version', 0, /version/],
        ['independentPredictions', 'yes', /independentPredictions/],
        ['supportsFit', 1, /supportsFit/],
        ['defaultWeightNormalization', 'column', /normalization/],
        ['featureReferences', ['parent', 'parent'], /distinct/],
        ['featureReferences', ['__proto__'], /field names/],
        ['modelFormat', 'binary', /model format/],
        ['validateParameters', true, /parameter validator/],
        ['validateModel', {}, /model validator/],
        ['defaultColumns', ['x'], /defaultColumns/],
    ] as const)('rejects invalid %s without registering a partial definition', (field, value, error) => {
        // JavaScript callers can supply options that TypeScript would reject.
        const def = { name: 'invalid-extension', execute: async () => ({}), [field]: value };
        expect(() => registerAlgorithm(def)).toThrow(error);
        expect(hasRegisteredAlgorithm(def.name)).toBe(false);
    });

    it('reserves the built-ins and freezes the public definitions', () => {
        for (const def of new AutkComputeEngine().listAlgorithms()) {
            const { name } = def;
            expect(registeredAlgorithm(name)).toBe(def);
            expect(Object.isFrozen(def)).toBe(true);
            checkAlgorithm(def);
            expect(() => unregisterAlgorithm(name)).toThrow(/reserved/);
            expect(() => registerAlgorithm(def)).toThrow(/already/);
        }
    });
    it('isolates a registered definition from later alterations', () => {
        const def = {
            name: 'fixture-test',
            featureReferences: ['parent'],
            inputs: ['v'],
            async execute() {
                return {};
            },
        };
        registerAlgorithm(def);
        try {
            def.inputs.push('changed');
            def.featureReferences.push('changed');
            expect(registeredAlgorithm(def.name)?.featureReferences).toEqual(['parent']);
            expect(registeredAlgorithm(def.name)?.inputs).toEqual(['v']);
            expect(() => checkAlgorithm(def)).not.toThrow();
            expect(() => checkAlgorithm({ ...def, inputs: ['v', 'v'] })).toThrow(/distinct/);
        } finally {
            unregisterAlgorithm(def.name);
        }
        expect(hasRegisteredAlgorithm(def.name)).toBe(false);
    });
    it('validates snapshots before using the GPU', () => {
        const snapshot = {
            algorithm: 'standardize',
            version: 1,
            parameters: {},
            attributes: ['v'],
            columns: ['z'],
            data: { mean: [2], scale: [1] },
        };
        expect(() => ComputeModel.fromJSON({ ...snapshot, columns: ['x', 'y'] })).toThrow(/result columns/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, algorithm: 'descriptive-statistics' })).toThrow(
            /result columns/,
        );
        expect(() => ComputeModel.fromJSON({ ...snapshot, data: { mean: [2], scale: [1e-80] } })).toThrow(/model/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, data: { mean: Array(1), scale: [1] } })).toThrow(/model/);
        const model = ComputeModel.fromJSON(snapshot);
        snapshot.data.mean[0] = 99;
        expect(model.toJSON().data.mean).toEqual([2]);
        expect(() => ComputeModel.fromJSON({ ...snapshot, version: 2 })).toThrow(/version/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, data: { mean: [2], scale: [0] } })).toThrow(/model/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, data: { mean: [Infinity], scale: [1] } })).toThrow(/model/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, algorithm: 'linear-regression' })).toThrow(/model/);
    });
    it('checks binding names, widths and target declarations before device acquisition', async () => {
        const engine = new AutkComputeEngine();
        const def = {
            name: 'binding-test',
            inputs: ['a'],
            outputWidth: 1,
            async execute() {
                return {};
            },
        };
        expect(() => checkAlgorithm({ ...def, outputWidth: -1 })).toThrow(/width/);
        expect(() => checkAlgorithm({ ...def, requiresTarget: 1 as unknown as boolean })).toThrow(/boolean/);
        registerAlgorithm(def);
        try {
            const options = { algorithm: def.name, collection: rows([92]), attributes: { a: 'v' } };
            await expect(engine.run({ ...options, attributes: { a: 'v', typo: 'v' } })).rejects.toThrow(/named inputs/);
            await expect(engine.run({ ...options, attributes: ['v', 'key'] })).rejects.toThrow(/input width/);
            await expect(engine.run({ ...options, outputColumns: ['x', 'y'] })).rejects.toThrow(/result columns/);
            expect(() =>
                ComputeModel.fromJSON({
                    algorithm: def.name,
                    parameters: {},
                    version: 1,
                    attributes: ['v', 'key'],
                    columns: ['x'],
                    data: {},
                }),
            ).toThrow(/input width/);
        } finally {
            unregisterAlgorithm(def.name);
        }
    });
    it('rejects missing data, unsupported algorithms and canceled requests', async () => {
        const engine = new AutkComputeEngine();
        const options = { algorithm: 'standardize', attributes: ['v'], collection: rows([99]) };
        await expect(engine.run({ ...options, signal: AbortSignal.abort() })).rejects.toMatchObject({
            name: 'AbortError',
        });
        await expect(engine.run({ ...options, algorithm: 'absent' })).rejects.toThrow(/Unknown/);
        await expect(engine.run({ ...options, attributes: ['missing'] })).rejects.toThrow(/finite/);
        await expect(engine.fit({ ...options, algorithm: 'linear-regression' })).rejects.toThrow(/target/);
    });
});
