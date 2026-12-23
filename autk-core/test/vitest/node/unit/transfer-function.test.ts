import { expect, it } from 'vitest';
import { buildTransferContext, computeAlphaByte, type TransferFunction } from '../../../../src';

function sample(values: number[], config?: TransferFunction) {
    const context = buildTransferContext(values, config);
    return values.map(value => computeAlphaByte(value, context));
}

it('distinguishes distance from the center, proximity to it and signed linear order', () => {
    const values = [-2, -1, 0, 1, 2];
    expect(sample(values)).toEqual([255, 128, 0, 128, 255]);
    expect(sample(values, { mode: 'near-zero' })).toEqual([0, 128, 255, 128, 0]);
    expect(sample(values, { mode: 'linear' })).toEqual([0, 64, 128, 191, 255]);
});

it('applies gamma before the opacity interval and clamps out-of-range samples', () => {
    const context = buildTransferContext([2, 4, 6], { zeroCenter: 2, gamma: 2, opacityMin: 0.2, opacityMax: 0.6 });
    expect([2, 4, 6, 20, NaN].map(value => computeAlphaByte(value, context))).toEqual([51, 77, 153, 153, 0]);
});

it('handles empty and constant ranges without dividing by zero', () => {
    expect(buildTransferContext([])).toMatchObject({ validCount: 0, range: 0, maxAbsDistance: 0 });
    expect(sample([0])).toEqual([0]);
    expect(sample([0], { mode: 'near-zero' })).toEqual([255]);
    expect(sample([7, 7], { mode: 'linear' })).toEqual([0, 0]);
});
