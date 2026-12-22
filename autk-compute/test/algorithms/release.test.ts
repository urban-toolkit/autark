import { describe, expect, it } from 'vitest';
import { AutkComputeEngine, ComputeModel, registeredAlgorithm, unregisterAlgorithm } from '../../src';

const engine = new AutkComputeEngine();
const collection = {
    type: 'FeatureCollection' as const,
    features: [{ type: 'Feature' as const, geometry: null, properties: { x: 2, y: 1 } }],
};

describe('Registered estimators and analyses', () => {
    for (const name of [
        'min-max',
        'correlation-matrix',
        'kde',
        'ridge-regression',
        'logistic-regression',
        'shortest-path',
        'multi-source-shortest-path',
    ]) {
        it(name + ' is listed and reserved', () => {
            expect(engine.listAlgorithms().some((a) => a.name === name)).toBe(true);
            expect(() => unregisterAlgorithm(name)).toThrow(/reserved/);
        });
    }
    for (const algorithm of ['correlation-matrix', 'shortest-path', 'multi-source-shortest-path']) {
        it('rejects a fitted ' + algorithm, async () => {
            expect(() => engine.pipeline([{ algorithm }])).toThrow(/reusable/);
            await expect(engine.fit({ algorithm, attributes: ['x'], collection })).rejects.toThrow(/reusable/);
        });
    }
    for (const [algorithm, parameters] of [
        ['kde', { bandwidth: 0 }],
        ['kde', { bandwidth: '1' }],
        ['ridge-regression', { alpha: -1 }],
        ['ridge-regression', { alpha: 0 }],
        ['logistic-regression', { alpha: 0 }],
        ['logistic-regression', { tolerance: -1 }],
        ['logistic-regression', { output: 'unknown' }],
        ['logistic-regression', { maxIterations: 0.5 }],
    ] as const) {
        it('validates ' + algorithm + ' ' + JSON.stringify(parameters) + ' before dispatch', async () => {
            await expect(
                engine.run({ collection, attributes: ['x'], target: 'y', algorithm, parameters }),
            ).rejects.toThrow(/bandwidth|alpha|tolerance|probability|maxIterations/);
        });
    }
    it('keeps path costs unnormalized by default', () => {
        for (const name of ['shortest-path', 'multi-source-shortest-path'])
            expect(registeredAlgorithm(name)?.defaultWeightNormalization).toBe('none');
    });
    it('rejects invalid saved models', () => {
        const restore = (algorithm: string, data: Record<string, number[]>) =>
            ComputeModel.fromJSON({ algorithm, attributes: ['x'], columns: ['y'], parameters: {}, data, version: 1 });
        expect(() => restore('min-max', { min: [2], max: [1] })).toThrow(/bounds/);
        expect(() => restore('kde', { samples: [] })).toThrow(/sample/);
        expect(() => restore('logistic-regression', { mean: [0], coefficients: [1] })).toThrow(/logistic/);
        expect(() => restore('ridge-regression', { coefficients: [1] })).toThrow(/regression/);
    });
});
