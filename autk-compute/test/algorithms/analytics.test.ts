import { describe, it, expect } from 'vitest';
import {
    AutkComputeEngine,
    ComputeModel,
    ComputeGpgpu,
    registeredAlgorithm,
    hasRegisteredAlgorithm,
    registerAlgorithm,
    unregisterAlgorithm,
    checkAlgorithm,
} from '../../src';
import { groupsFor, relatedRows } from '../../src/pipelines/gpgpu/feature-sets';
import { projections, SLICE_FLOATS } from '../../src/pipelines/render/projection';
import type { FeatureCollection } from 'geojson';

function rows(ids: number[]): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        features: ids.map((autkId, i) => ({
            type: 'Feature',
            autkId,
            geometry: null,
            properties: { key: [1, '1', 1][i], v: i },
        })),
    };
}

describe('algorithm extension contract', () => {
    it('reserves the built-ins and freezes the public definitions', () => {
        for (const name of ['standardize', 'kmeans', 'linear-regression', 'descriptive-statistics', 'pca', 'moran-i', 'knn-regression', 'knn-classification', 'dbscan', 'min-max', 'correlation-matrix', 'kde', 'ridge-regression', 'logistic-regression', 'shortest-path', 'multi-source-shortest-path']) {
            const def = registeredAlgorithm(name)!;
            expect(Object.isFrozen(def)).toBe(true);
            checkAlgorithm(def);
            expect(() => unregisterAlgorithm(name)).toThrow(/reserved/);
            expect(() => registerAlgorithm(def)).toThrow(/already/);
        }
    });
    it('isolates a registered definition from later alterations', () => {
        const def = {
            name: 'fixture-test',
            inputs: ['v'],
            async execute() {
                return {};
            },
        };
        registerAlgorithm(def);
        try {
            def.inputs.push('changed');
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

describe('membership and provenance', () => {
    it('groups typed keys in first-seen order with source IDs', () => {
        const groups = groupsFor(rows([23, 47, 8]), { type: 'group', groupBy: 'key' });
        expect([...groups.members]).toEqual([0, 2, 1]);
        expect([...groups.offsets]).toEqual([0, 2, 3]);
        expect(groups.output.features.map((f) => f.properties)).toEqual([
            { key: 1, sourceAutkIds: [23, 8] },
            { key: '1', sourceAutkIds: [47] },
        ]);
        expect(() => groupsFor(rows([1]), { type: 'group', groupBy: 'absent' })).toThrow(/keys/);
    });
    it('resolves overlapping lists and rejects unknown and duplicate IDs', () => {
        const collection = rows([91, 45]);
        const set = {
            collection: rows([77, 88]),
            variableMapping: { v: 'v' },
            members: new Map([
                [45, [77]],
                [91, [88, 77]],
            ]),
        };
        expect([...relatedRows(collection, set)!.members]).toEqual([1, 0, 0]);
        set.members.set(91, [77, 77]);
        expect(() => relatedRows(collection, set)).toThrow(/duplicate/);
        set.members.set(91, [999]);
        expect(() => relatedRows(collection, set)).toThrow(/Unknown/);
    });
    it('returns an empty collection without invoking a scan on zero rows', async () => {
        const result = await new ComputeGpgpu().run({
            scope: { type: 'collection' },
            collection: rows([]),
            variableMapping: { v: 'v' },
            wgslBody: 'return vAt(0u);',
            resultField: 'v',
        });
        expect(result.features).toEqual([]);
    });
});

it('fits interval projections independently of batch boundaries', () => {
    const points = new Float32Array([1, 0, 1, 0, 0, 0, 0, 0, -1, 1, 1, 0, 0, 0, 0, 0]);
    const interval = {
        type: 'directional-interval' as const,
        start: [0, 0, 1] as const,
        end: [1, 0, 1] as const,
        samples: 3,
    };
    const packed = projections(interval, new Float32Array(), points, 32, 0);
    expect(packed.slice(1, 1)).toEqual(packed.slice(0, 3).slice(SLICE_FLOATS, 2 * SLICE_FLOATS));
    expect(packed.slice(1, 1)[2]).toBeCloseTo(-Math.tan(Math.PI / 8));
    expect(() => projections({ ...interval, end: [1, 0, 0] }, new Float32Array(), points, 32, 0)).toThrow(/90 degrees/);
});

it('supports half-open directional intervals and validates projective matrices at f32 precision', () => {
    const interval = {
        type: 'directional-interval' as const,
        start: [0, 0, 1] as const,
        end: [1, 0, 1] as const,
        samples: 60,
        includeEnd: false,
    };
    const points = new Float32Array(8);
    const empty = new Float32Array();
    const steps: number[] = [];
    const views = projections(interval, empty, points, 64, 0, ({ direction, index }) => {
        steps.push(index);
        expect(Math.atan2(direction[0], direction[2])).toBeCloseTo((index * Math.PI) / 240, 10);
        return [1, 0, 0, 0, 1, 0, index, 0, 1];
    });
    const last = views.slice(59, 1);
    expect(steps).toEqual([59]);
    expect(last[24]).toBe(59);
    expect(last[2]).toBeCloseTo(-Math.tan(((Math.PI / 4) * 59) / 60));
    expect(views.slice(0, 60).slice(-SLICE_FLOATS)).toEqual(last);
    for (const matrix of [[], [1, 0, 0, 0, 1, 0, 0, 0, 1e-90], [1, 0, 0, 0, 1, 0, 0, 0, Infinity]]) {
        expect(() => projections(interval, empty, points, 64, 0, matrix)).toThrow(/projection/);
    }
    expect(() => projections(interval, empty, points, 64, 0, () => [1, 0, 0, 1, 0, 0, 0, 0, 1]).slice(0, 1)).toThrow(
        /invertible/,
    );
});
