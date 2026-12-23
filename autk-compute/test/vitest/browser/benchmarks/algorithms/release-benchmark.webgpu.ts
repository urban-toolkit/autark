import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { GpuWorkspace, type GpuMatrix, type GpuAlgorithmParams } from '../../../../../src';

// Test throughput and buffer budgets separately from the accuracy fixtures.
// Inputs and the fixed graph are resident before each measured call.
async function measure(algorithm: string, n: number) {
    return GpuWorkspace.run(async (gpu) => {
        const path = algorithm.endsWith('shortest-path');
        const one = path || algorithm === 'moran-i';
        const data = Float32Array.from({ length: n * (one ? 1 : 2) }, (_, i) => {
            if (path) return Number(i === 0 || (algorithm === 'multi-source-shortest-path' && i === 3));
            const row = one ? i : Math.floor(i / 2);
            const side = Math.ceil(Math.sqrt(n));
            return (i % 2 === 0 && !one ? row % side : Math.floor(row / side)) / side;
        });
        const input = await gpu.upload(data, one ? 1 : 2);
        const params: GpuAlgorithmParams = { algorithm, input };
        if (path || algorithm === 'moran-i') {
            // A binary tree keeps shortest-path hop counts logarithmic.
            const offsets = new Uint32Array(n + 1);
            const links: number[] = [];
            for (let i = 0; i < n; i++) {
                if (i > 0) links.push((i - 1) >> 1);
                if (2 * i + 1 < n) links.push(2 * i + 1);
                if (2 * i + 2 < n) links.push(2 * i + 2);
                offsets[i + 1] = links.length;
            }
            params.weights = {
                offsets: await gpu.upload(offsets),
                indices: await gpu.upload(Uint32Array.from(links)),
                values: await gpu.upload(new Float32Array(links.length).fill(1)),
            };
        }
        if (algorithm.endsWith('regression') || algorithm === 'knn-classification') {
            const labels = algorithm === 'logistic-regression' || algorithm === 'knn-classification';
            params.target = await gpu.upload(
                Float32Array.from({ length: n }, (_, i) =>
                    labels
                        ? Number(data[2 * i] + data[2 * i + 1] + Math.sin(i) * 0.5 > 1)
                        : data[2 * i] - data[2 * i + 1],
                ),
            );
        }
        if (algorithm === 'dbscan') params.parameters = { eps: 1.5 / Math.ceil(Math.sqrt(n)), minSamples: 5 };
        if (algorithm === 'kde') params.parameters = { bandwidth: 0.1 };
        if (algorithm === 'kmeans') params.parameters = { k: 3 };
        const times: number[] = [];
        const resident = gpu.memory.liveBytes;
        let controlBytes = 0,
            outputBytes = 0;
        for (let round = 0; round <= 5; round++) {
            const before = gpu.readbacks.bytesRead;
            const t = performance.now();
            const result = await gpu.run(params);
            controlBytes = gpu.readbacks.bytesRead - before;
            const outputs = [
                result.output,
                ...Object.values(result.matrices ?? {}),
                ...Object.values(result.summary ?? {}),
                ...Object.values(result.metrics ?? {}),
            ].filter((m): m is GpuMatrix => typeof m === 'object');
            if (!outputs.length) throw new Error('Missing results for ' + algorithm);
            for (const out of new Set(outputs)) {
                const v = await gpu.read(out);
                if (!v.every(Number.isFinite)) throw new Error('Nonfinite ' + algorithm);
            }
            if (round) times.push(performance.now() - t);
            outputBytes = gpu.readbacks.bytesRead - before - controlBytes;
            for (const out of new Set(outputs)) gpu.release(out);
            if (gpu.memory.liveBytes !== resident) throw new Error(algorithm + ' retained temporary buffers');
        }
        return {
            algorithm,
            n,
            medianMs: +times.sort((a, b) => a - b)[2].toFixed(3),
            peakBytes: gpu.memory.peakBytes,
            controlBytes,
            outputBytes,
        };
    });
}

async function runWebGpuCases() {
    const results = [];
    for (const n of [1024, 8192]) {
        for (const algorithm of [
            'descriptive-statistics',
            'standardize',
            'linear-regression',
            'kmeans',
            'pca',
            'knn-classification',
            'knn-regression',
            'dbscan',
            'moran-i',
            'min-max',
            'correlation-matrix',
            'kde',
            'ridge-regression',
            'logistic-regression',
            'shortest-path',
            'multi-source-shortest-path',
        ]) {
            results.push(await measure(algorithm, n));
        }
    }
    return results;
}

test('release benchmark', gpuCase(runWebGpuCases), 600_000);
