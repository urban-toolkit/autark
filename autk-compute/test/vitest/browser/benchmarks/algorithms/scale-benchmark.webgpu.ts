import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { GpuWorkspace } from '../../../../../src';
import type { GpuMatrix } from '../../../../../src';

async function measure<T>(run: () => Promise<T>) {
    const times: number[] = [];
    let last = await run();
    for (let i = 0; i < 3; i++) {
        const t = performance.now();
        last = await run();
        times.push(performance.now() - t);
    }
    return { medianMs: times.sort((a, b) => a - b)[1], last };
}

async function neighbors(rows: number, cols: number) {
    let seed = 31;
    const values = Float32Array.from({ length: rows * cols }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed >>> 22) / 1024;
    });
    return GpuWorkspace.run(async (gpu) => {
        const points = await gpu.upload(values, cols);
        const read = async (work: Promise<GpuMatrix>) => {
            const out = await work;
            const labels = await gpu.read(out);
            gpu.release(out);
            return labels;
        };
        const k = 5;
        const direct = await measure(() => read(gpu.nearestNeighbors(points, { k, strategy: 'brute-force' })));
        const indexed = await measure(() => read(gpu.nearestNeighbors(points, { k, strategy: 'bvh' })));
        const index = await gpu.spatialIndex(points);
        const reused = await measure(() => read(index.nearestNeighbors({ k })));
        index.release();
        if (!direct.last.every((v, i) => v === indexed.last[i] && v === reused.last[i]))
            throw new Error('Index disagreement at ' + cols);
        if (gpu.readbacks.reads !== 12) throw new Error('Intermediate KNN readback');
        return {
            rows,
            cols,
            direct: direct.medianMs,
            indexed: indexed.medianMs,
            reused: reused.medianMs,
            peak: gpu.memory.peakBytes,
            outputBytes: direct.last.byteLength,
        };
    });
}

async function summary(batchSize?: number) {
    const rows = 2 ** 20,
        cols = 6;
    const timed = await measure(() =>
        GpuWorkspace.run(async (gpu) => {
            const size = batchSize ?? gpu.batchRows(cols);
            function* chunks() {
                for (let offset = 0; offset < rows; offset += size) {
                    const n = Math.min(rows - offset, size);
                    const data = new Float32Array(n * cols);
                    for (let r = 0; r < n; r++)
                        for (let j = 0; j < cols; j++) data[r * cols + j] = ((r + offset) % 256) + j;
                    yield data;
                }
            }
            const s =
                size >= rows
                    ? await gpu.summarize(await gpu.upload(chunks().next().value!, cols))
                    : await gpu.summarizeBatches(chunks(), cols);
            if (gpu.readbacks.reads !== 0) throw new Error('Intermediate summary readback');
            const means = await gpu.read(s.mean),
                variances = await gpu.read(s.variance);
            means.forEach((v, j) => {
                if (Math.abs(v - 127.5 - j) > 1e-4 || Math.abs(variances[j] - 5461.25) > 0.01)
                    throw new Error('Incorrect batched statistics');
            });
            return { rows, cols, size, peak: gpu.memory.peakBytes, bytesRead: gpu.readbacks.bytesRead };
        }),
    );
    return { ...timed.last, medianMs: timed.medianMs };
}

async function runWebGpuCases() {
    const results = [];
    for (const cols of [1, 2, 3, 4, 5, 6, 8, 12, 24]) results.push(await neighbors(16384, cols));
    for (const cols of [5, 6, 8]) results.push(await neighbors(32768, cols));
    for (const cols of [5, 6]) results.push(await neighbors(65536, cols));
    return { results, statistics: [await summary(2 ** 20), await summary(), await summary(65536)] };
}

test('scale benchmark', gpuCase(runWebGpuCases), 600_000);
