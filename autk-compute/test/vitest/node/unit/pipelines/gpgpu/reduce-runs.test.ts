import { expect, it } from 'vitest';
import { AutkComputeEngine } from '../../../../../../src';

const mask = new Uint8Array([1, 0]);

it.each([
    { reason: 'missing masks', masks: [], order: [0] },
    { reason: 'inconsistent dimensions', masks: [mask, new Uint8Array([1])], order: [0] },
    { reason: 'empty sequence', masks: [mask], order: [] },
    ...[-2, 0.5, 1].map(index => ({ reason: 'invalid index ' + index, masks: [mask], order: [index] })),
])('rejects $reason before dispatch', async ({ masks, order }) => {
    await expect(new AutkComputeEngine().reduceRuns(masks, order)).rejects.toThrow(/mask dimensions or sequence/);
});
