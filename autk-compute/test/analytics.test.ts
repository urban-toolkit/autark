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
} from '../src';
import { groupsFor, relatedRows } from '../src/feature-sets';
import { projections } from '../src/render/projection';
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
    it('reserves all four built-ins and freezes the public definitions', () => {
        for (const name of ['standardize', 'kmeans', 'linear-regression', 'descriptive-statistics']) {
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
        const model = ComputeModel.fromJSON(snapshot);
        snapshot.data.mean[0] = 99;
        expect(model.toJSON().data.mean).toEqual([2]);
        expect(() => ComputeModel.fromJSON({ ...snapshot, version: 2 })).toThrow(/version/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, data: { mean: [2], scale: [0] } })).toThrow(/model/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, data: { mean: [Infinity], scale: [1] } })).toThrow(/model/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, algorithm: 'linear-regression' })).toThrow(/model/);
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
    expect(packed.slice(1, 1)).toEqual(packed.slice(0, 3).slice(16, 32));
    expect(packed.slice(1, 1)[2]).toBeCloseTo(-Math.tan(Math.PI / 8));
    expect(() => projections({ ...interval, end: [1, 0, 0] }, new Float32Array(), points, 32, 0)).toThrow(/90 degrees/);
});
