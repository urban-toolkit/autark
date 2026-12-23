import { describe, expect, it } from 'vitest';
import { AutkComputeEngine, ComputeModel, registeredAlgorithm } from '../../../../../src';

const engine = new AutkComputeEngine();
const collection = {
    type: 'FeatureCollection' as const,
    features: [{ type: 'Feature' as const, geometry: null, properties: { x: 2 } }],
};
const snapshot = {
    version: 1,
    attributes: ['x'],
    columns: ['prediction'],
    parameters: { k: 2 },
    data: { samples: [1, 3], targets: [1, 7] },
};

describe('KNN model validation', () => {
    for (const algorithm of ['knn-regression', 'knn-classification']) {
        it(algorithm + ' checks targets, k and stored row shapes', async () => {
            const model = ComputeModel.fromJSON({ ...snapshot, algorithm });
            expect(model.toJSON()).toEqual({ ...snapshot, algorithm });
            await expect(engine.fit({ algorithm, collection, attributes: ['x'] })).rejects.toThrow(/target/);
            for (const k of [0, 1.1, -1, 3]) {
                expect(() => ComputeModel.fromJSON({ ...snapshot, algorithm, parameters: { k } })).toThrow(/k/);
            }
            expect(() =>
                ComputeModel.fromJSON({ ...snapshot, algorithm, data: { samples: [2], targets: [4, 8] } }),
            ).toThrow(/dimensions/);
            expect(() => engine.pipeline([{ algorithm }, { algorithm: 'standardize' }])).toThrow(/target/);
        });
    }
});

describe('DBSCAN is a run-only analysis', () => {
    const algorithm = 'dbscan';
    it('rejects fitting, fitted stages and fake snapshots', async () => {
        expect(registeredAlgorithm(algorithm)?.supportsFit).toBe(false);
        await expect(engine.fit({ algorithm, collection, attributes: ['x'] })).rejects.toThrow(/reusable/);
        expect(() => engine.pipeline([{ algorithm }])).toThrow(/reusable/);
        expect(() => ComputeModel.fromJSON({ ...snapshot, algorithm })).toThrow(/reusable/);
    });
    it('rejects invalid density thresholds before dispatch', async () => {
        const invalid: Record<string, number>[] = [
            { eps: 0 },
            { eps: -1 },
            { eps: 1e30 },
            { minSamples: 0 },
            { minSamples: 1.5 },
        ];
        for (const parameters of invalid) {
            await expect(engine.run({ algorithm, collection, attributes: ['x'], parameters })).rejects.toThrow(
                /eps|minSamples/,
            );
        }
    });
});
