import { describe, expect, it } from 'vitest';
import { registerAlgorithm } from '../../../../../src';
import { numericSource, trainingOffsets, translateState } from '../../../../../src/algorithms/coordinates';
import { batchRows } from '../../../../../src/workspace/stdlib/statistics/batches';

describe('Dense collection planning', () => {
    it('selects offsets per column before packing, independent of batch boundaries', () => {
        const rows = [0, 1, 2].map((i) => ({
            type: 'Feature' as const,
            geometry: null,
            properties: { t: 1700000000000 + i, x: [-1e7, 0, 0.001][i] },
        }));
        const source = numericSource(rows, ['properties.t', 'x'], true);
        expect(source.offsets).toEqual([1700000000000, 0]);
        expect(source.pack(2, 1)).toEqual(new Float32Array([2, 0.001]));
        expect(numericSource(rows, ['t'], false).offsets).toEqual([0]);
    });

    it('restores source units on portable models without mutating the learned state', () => {
        const fields = { fields: ['means'], response: 'means', slopes: 'coefficients' };
        const data = { means: [2, 3, 8], coefficients: [1, 2], intercept: [0] };
        const origins = [100, 300, 1000];
        const portable = translateState(fields, data, origins, 1);
        expect(portable).toEqual({ means: [102, 303, 1008], coefficients: [1, 2], intercept: [300] });
        expect(trainingOffsets(fields, portable, 2)).toEqual([102, 303, 1008]);
        expect(translateState(fields, portable, origins, -1)).toEqual(data);
    });

    it('bounds chunks by the device, a working budget and an optional smaller user limit', () => {
        expect(batchRows(2, 100)).toBe(12);
        expect(batchRows(2, 100, 8)).toBe(8);
        expect(batchRows(1, 2 ** 30)).toBe(2 ** 22);
        expect(() => batchRows(26, 100)).toThrow(/single row/);
        for (const invalid of [0, -1, NaN, 1.2]) expect(() => batchRows(2, 100, invalid)).toThrow(/batchSize/);
    });

    it('rejects inconsistent registration flags before dispatch', () => {
        const definition = {
            name: 'test-batch',
            async execute() {
                return {};
            },
        };
        expect(() => registerAlgorithm({ ...definition, translation: { fields: [], response: 'mean' } })).toThrow(
            /translation/,
        );
        expect(() =>
            registerAlgorithm({
                ...definition,
                async fitSummary() {
                    return {};
                },
            }),
        ).toThrow(/independent/);
    });
});
