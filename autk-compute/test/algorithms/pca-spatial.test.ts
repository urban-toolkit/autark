import { describe, expect, it } from 'vitest';
import { AutkComputeEngine, ComputeModel, type SpatialNeighbor } from '../../src';
import { packWeights } from '../../src/workspace/stdlib/spatial/weights';

const collection = {
    type: 'FeatureCollection' as const,
    features: [12, 45, 9].map((autkId) => ({
        type: 'Feature' as const,
        autkId,
        geometry: null,
        properties: { value: autkId },
    })),
};

describe('Spatial weighting by session identity', () => {
    const links = (first: readonly SpatialNeighbor[]) =>
        new Map<number, readonly SpatialNeighbor[]>([
            [9, []],
            [45, [12]],
            [12, first],
        ]);
    it('packs directed links in collection order and leaves isolated rows empty', () => {
        const graph = links([9, { id: 45, weight: 3 }]);
        const weights = packWeights(collection, graph, true);
        expect([...weights.offsets]).toEqual([0, 2, 3, 3]);
        expect([...weights.indices]).toEqual([2, 1, 0]);
        expect([...weights.values]).toEqual([0.25, 0.75, 1]);
        expect([...packWeights(collection, graph, false).values]).toEqual([1, 3, 1]);
    });
    it('rejects invalid membership and ambiguous normalization', () => {
        for (const row of [
            [12],
            [9, 9],
            [0],
            [{ id: 9, weight: 0 }],
            [{ id: 9, weight: -1 }],
            [{ id: 45, weight: NaN }],
        ])
            expect(() => packWeights(collection, links(row), true)).toThrow();
        expect(() => packWeights(collection, new Map(), true)).toThrow(/list/);
        expect(() =>
            packWeights(
                collection,
                new Map([
                    [12, []],
                    [45, []],
                    [9, []],
                ]),
                true,
            ),
        ).toThrow(/edge/);
    });
});

describe('Portable PCA and spatial summaries', () => {
    const snapshot = {
        algorithm: 'pca',
        version: 1,
        attributes: ['x', 'y'],
        parameters: { components: 1 },
        columns: ['pc1'],
        data: { mean: [0, 0], components: [1, 0], explainedVariance: [2], explainedVarianceRatio: [0.8] },
    };
    it('validates dynamic shape when restoring a model', () => {
        expect(ComputeModel.fromJSON(snapshot).toJSON()).toEqual(snapshot);
        expect(() => ComputeModel.fromJSON({ ...snapshot, columns: ['x', 'y'] })).toThrow(/result columns/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, parameters: { components: 0 } })).toThrow(/components/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, data: { ...snapshot.data, components: [1] } })).toThrow(
            /PCA/,
        );
    });
    it('keeps a global statistic out of fitted pipelines', async () => {
        const engine = new AutkComputeEngine();
        expect(() => engine.pipeline([{ algorithm: 'moran-i' }])).toThrow(/reusable/);
        await expect(engine.fit({ algorithm: 'moran-i', collection, attributes: ['value'] })).rejects.toThrow(
            /reusable/,
        );
    });
});

describe('Moran permutation parameters', () => {
    const engine = new AutkComputeEngine();
    for (const parameters of [
        { permutations: -1 },
        { permutations: 0.5 },
        { permutations: 2 ** 24 },
        { seed: -1 },
        { seed: 2 ** 32 },
        { seed: 1.5 },
        { alternative: 'both' },
    ]) {
        it('rejects ' + JSON.stringify(parameters) + ' before acquiring a device', async () => {
            const analysis = engine.run({
                collection,
                algorithm: 'moran-i',
                attributes: ['value'],
                weights: { k: 1 },
                parameters,
            });
            await expect(analysis).rejects.toThrow(/permutation count|seed|two-sided/);
        });
    }
});
