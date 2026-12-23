import { test } from 'vitest';
import { gpuCase } from '../../../../../../../../test/fixtures/webgpu';
import '../../../../../../fixtures/gpu-errors';
import { GpuWorkspace } from '../../../../../../../src';
import reference from '../../../../../../fixtures/moran-reference.json';

function check(ok: boolean, msg: string) {
    if (!ok) throw new Error(msg);
}

async function rejects(call: () => unknown, pattern: RegExp) {
    try {
        await call();
    } catch (err) {
        if (pattern.test(String(err))) return;
        throw err;
    }
    throw new Error('Expected ' + pattern);
}

async function runWebGpuCases() {
    const { seed } = reference;
    return GpuWorkspace.run(async (gpu) => {
        const random = await gpu.random(32768, { seed, cols: 2 });
        const shuffled = await gpu.permutation(10, { count: 1024, seed });
        const part = await gpu.permutation(10, { count: 4, seed, stream: 511 });
        const single = await gpu.permutation(1, { seed: 0xffffffff });
        const other = await gpu.random(5, { seed: seed + 1 });
        const replay = await gpu.random(5, { seed, stream: 1 });
        const values = await gpu.upload([1, 4, 3, 6, 5, 8], 2);
        const ids = await gpu.upload(new Uint32Array([0, 1, 1, 2, 0, 2]), 2);
        const weights = await gpu.upload([1, 3, 2, 2, 0, 0], 2);
        const mask = await gpu.upload(new Uint32Array([1, 0, 1]));
        const sums = await gpu.neighborReduce(values, ids, 'sum', { weights });
        const means = await gpu.neighborReduce(values, ids, 'mean', { weights, empty: -1 });
        const masked = await gpu.neighborReduce(values, ids, 'mean', { weights, mask, empty: -1 });
        check(gpu.readbacks.bytesRead === 0, 'Unexpected control read');
        const u = await gpu.read(random);
        const expected = reference.uniform;
        check(
            expected.every((v, i) => v === u[i * 2]),
            'Uniform reference mismatch',
        );
        check(
            (await gpu.read(other)).some((v, i) => v !== expected[i]),
            'Seed ignored',
        );
        check(
            (await gpu.read(replay)).every((v, i) => v === u[i * 2 + 1]),
            'Stream changed',
        );
        check(
            u.every((x) => x >= 0 && x < 1),
            'Invalid uniform range',
        );
        const mean = Array.from(u).reduce((acc, x) => acc + x, 0) / u.length;
        check(Math.abs(mean - 0.5) < 0.006, 'Unexpected sample mean ' + mean);
        const full = await gpu.read(shuffled);
        check(
            reference.firstOrder.every((v, i) => v === full[i * 1024]),
            'Permutation reference mismatch',
        );
        check(
            (await gpu.read(part)).every((v, i) => v === full[Math.floor(i / 4) * 1024 + 511 + (i % 4)]),
            'Batch boundary',
        );
        check((await gpu.read(single))[0] === 0, 'Single row');
        const positionCounts = new Uint32Array(100);
        for (let col = 0; col < 1024; col++) {
            const order = Array.from({ length: 10 }, (_, r) => full[1024 * r + col]);
            order.forEach((id, r) => positionCounts[10 * r + id]++);
            check(new Set(order).size === 10 && Math.max(...order) < 10, 'Invalid permutation');
        }
        // Fixed-seed smoke check for a position that is skipped or systematically favored.
        check(
            positionCounts.every((n) => n >= 60 && n <= 150),
            'Unexpected permutation frequencies',
        );
        for (const [m, expected] of [
            [sums, [10, 22, 16, 28, 0, 0]],
            [means, [2.5, 5.5, 4, 7, -1, -1]],
            [masked, [1, 4, 5, 8, -1, -1]],
        ] as const)
            check(
                (await gpu.read(m)).every((v, i) => v === expected[i]),
                'Weighted reduction mismatch',
            );
        await rejects(() => gpu.permutation(3, { stream: 0xffffffff, count: 2 }), /stream/);
        await rejects(() => gpu.permutation(0), /matrix/);
        await rejects(() => gpu.random(10, { seed: -1 }), /seed/);
        await rejects(() => gpu.random(1, { cols: 1.5 }), /matrix/);
        await rejects(() => gpu.neighborReduce(values, ids, 'mode', { weights }), /sum or mean/);
        await rejects(() => gpu.neighborReduce(values, ids, 'mean', { weights: ids }), /weight/);
        return {
            passed: ['seeded-random-and-streams', 'fisher-yates-and-batching', 'weighted-neighbor-reductions'],
            mean,
        };
    });
}

test('random', gpuCase(runWebGpuCases));
