import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../../../test/fixtures/webgpu';
import '../../../../../fixtures/gpu-errors';
import { AutkComputeEngine } from '../../../../../../src';

test('reduceRuns counts repeated slices across a word boundary and honors interval breaks', gpuCase(async () => {
    const masks = Array.from({ length: 34 }, (_, i) => Uint8Array.of(
        i === 31 || i === 32 ? 255 : 0, i === 0 ? 1 : 0, 1, 0,
    ));
    const { count, longestRun } = await new AutkComputeEngine().reduceRuns(masks, [31, 32, -1, 32, 31, 31, 0, 33]);
    expect([...count]).toEqual([5, 1, 7, 0]);
    expect([...longestRun]).toEqual([3, 1, 5, 0]);
    return { passed: ['mask-packing-and-breaks'] };
}));
