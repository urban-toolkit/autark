import { getFeatureIds } from '@urban-toolkit/autk-core';
import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
// End-to-end host timings include attribute packing, weights, GPU execution and host results.
import { AutkComputeEngine } from '@urban-toolkit/autk-compute';

async function measure<T>(run: () => Promise<T>) {
    let result = await run();
    const samples = [];
    for (let i = 0; i < 5; i++) {
        const start = performance.now();
        result = await run();
        samples.push(performance.now() - start);
    }
    return { result, medianMs: samples.sort((a, b) => a - b)[2] };
}

async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    const results = [];
    for (const n of [1024, 16384, 65536]) {
        const collection = {
            type: 'FeatureCollection' as const,
            features: Array.from({ length: n }, (_, i) => {
                const x = (i % 97) - 48;
                const y = x / 2 + (((i * 19) % 67) - 33) / 4;
                return { type: 'Feature' as const, autkId: i + 1, properties: { x, y }, geometry: null };
            }),
        };
        const ids = getFeatureIds(collection);
        const neighbors = new Map(ids.map((id, i) => [id, [ids[(i + n - 1) % n], ids[(i + 1) % n]]]));
        const rows = collection.features.map((f) => f.properties);
        const avg = (key: 'x' | 'y') => rows.reduce((s, r) => s + r[key], 0) / n;
        const mx = avg('x'),
            my = avg('y');
        // Independent double-precision formulas for a symmetric 2 x 2 matrix and a ring graph.
        let xx = 0,
            xy = 0,
            yy = 0,
            cross = 0;
        rows.forEach(({ x, y }, i) => {
            xx += (x - mx) ** 2;
            yy += (y - my) ** 2;
            xy += (x - mx) * (y - my);
            cross += (x - mx) * (rows[(i + 1) % n].x - mx);
        });
        const angle = Math.atan2(2 * xy, xx - yy) / 2;
        const lambda = (xx + yy + Math.hypot(xx - yy, 2 * xy)) / (2 * (n - 1));
        const pca = await measure(() =>
            engine.run({ algorithm: 'pca', collection, attributes: ['x', 'y'], parameters: { components: 1 } }),
        );
        const moran = await measure(() =>
            engine.run({ algorithm: 'moran-i', collection, attributes: ['x'], weights: { neighbors } }),
        );
        const valueError = Math.abs(pca.result.model!.data.explainedVariance[0] / lambda - 1);
        const scoreError = rows.reduce((error, { x, y }, i) => {
            const score = (x - mx) * Math.cos(angle) + (y - my) * Math.sin(angle);
            return Math.max(error, Math.abs(score - pca.result.collection.features[i].properties!.compute.pc1));
        }, 0);
        const moranError = Math.abs(Number(moran.result.metrics.moranI) - cross / xx);
        if (!(valueError < 1e-5 && scoreError < 1e-3 && moranError < 1e-5))
            throw new Error(JSON.stringify({ n, valueError, scoreError, moranError }));
        results.push({ n, pcaMs: pca.medianMs, moranMs: moran.medianMs, valueError, scoreError, moranError });
    }
    return results;
}

test('pca spatial benchmark', gpuCase(runWebGpuCases), 600_000);
