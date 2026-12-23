import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { GpuWorkspace, type GpuMatrix } from '../../../../../src';

// Integer coordinates give exactly representable squared distances, even at ties.
function dataset(n: number) {
    let state = 73;
    const next = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state >>> 21;
    };
    const ids = new Set<number>();
    const xy = new Float32Array(n * 2);
    const y = new Float32Array(n);
    const category = new Float32Array(n);
    for (let i = 0; i < n;) {
        const x = next(),
            z = next();
        const id = x * 2048 + z;
        if (ids.has(id)) continue;
        ids.add(id);
        xy[i * 2] = x;
        xy[i * 2 + 1] = z;
        y[i] = (x - 2 * z) / 4;
        category[i] = Number(x >= z);
        i++;
    }
    return { xy, y, category };
}

function referenceKnn(data: ReturnType<typeof dataset>, n: number, k: number) {
    const { xy, y, category } = data;
    const means: number[] = [],
        classes: number[] = [];
    const best = new Float64Array(k);
    const ids = new Uint32Array(k);
    for (let i = n; i < y.length; i++) {
        best.fill(Infinity);
        for (let j = 0; j < n; j++) {
            const d = (xy[2 * i] - xy[2 * j]) ** 2 + (xy[2 * i + 1] - xy[2 * j + 1]) ** 2;
            if (d >= best[k - 1]) continue;
            let pos = k - 1;
            while (pos > 0 && best[pos - 1] > d) {
                ids[pos] = ids[pos - 1];
                best[pos] = best[pos - 1];
                pos--;
            }
            ids[pos] = j;
            best[pos] = d;
        }
        means.push(ids.reduce((sum, j) => sum + y[j], 0) / k);
        classes.push(Number(ids.reduce((sum, j) => sum + category[j], 0) > k / 2));
    }
    return { means, classes };
}

// Separated square lattices, sparse noise and border corners in interleaved order.
function blocks(n: number) {
    const points: number[] = [];
    for (let i = 0; i < 1024; i++) {
        for (let j = 0; j < n; j++) points.push((j % 4) * 50 + (i % 32), Math.floor(j / 4) * 50 + Math.floor(i / 32));
    }
    for (let i = 0; i < n * 4; i++) points.push(-20, i * 4);
    return new Float32Array(points);
}

// Independent density expansion using integer coordinate lookup, including self.
function referenceDbscan(xy: Float32Array, eps: number, minSamples: number) {
    const n = xy.length / 2;
    const positions = new Map<string, number>();
    for (let i = 0; i < n; i++) positions.set(xy[2 * i] + ',' + xy[2 * i + 1], i);
    const radius = Math.floor(eps);
    function neighbors(i: number) {
        const result: number[] = [];
        for (let x = -radius; x <= radius; x++)
            for (let y = -radius; y <= radius; y++) {
                if (x * x + y * y > eps * eps) continue;
                const j = positions.get(xy[2 * i] + x + ',' + (xy[2 * i + 1] + y));
                if (j !== undefined) result.push(j);
            }
        return result;
    }
    const labels = new Int32Array(n).fill(-1);
    const seen = new Set<number>();
    let count = 0;
    for (let i = 0; i < n; i++) {
        if (seen.has(i)) continue;
        seen.add(i);
        const queue = neighbors(i);
        if (queue.length < minSamples) continue;
        labels[i] = count;
        for (const j of queue) {
            if (!seen.has(j)) {
                seen.add(j);
                const links = neighbors(j);
                if (links.length >= minSamples) queue.push(...links);
            }
            if (labels[j] < 0) labels[j] = count;
        }
        count++;
    }
    return { labels, count };
}

async function measure(gpu: GpuWorkspace, fn: () => Promise<GpuMatrix>) {
    const times: number[] = [];
    const sample = async () => {
        const before = gpu.readbacks.bytesRead;
        const t = performance.now();
        const output = await fn();
        const control = gpu.readbacks.bytesRead - before;
        const values = await gpu.read(output);
        times.push(performance.now() - t);
        gpu.release(output);
        return { values, control };
    };
    await sample();
    times.length = 0;
    let result = await sample();
    for (let i = 1; i < 5; i++) result = await sample();
    return { ...result, ms: +times.sort((a, b) => a - b)[2].toFixed(2) };
}

async function runWebGpuCases() {
    const results = [];
    for (const n of [4096, 16384]) {
        const queries = n / 2,
            k = 5;
        const data = dataset(n + queries);
        const ref = referenceKnn(data, n, k);
        const xy = blocks(n / 1024);
        const parameters = { eps: 1.5, minSamples: 5 };
        const density = referenceDbscan(xy, parameters.eps, parameters.minSamples);
        results.push(
            await GpuWorkspace.run(async (gpu) => {
                const input = await gpu.upload(data.xy.subarray(0, n * 2), 2);
                const query = await gpu.upload(data.xy.subarray(n * 2), 2);
                const fit = async (algorithm: string, target: Float32Array) =>
                    gpu.fit({ algorithm, input, parameters: { k }, target: await gpu.upload(target.subarray(0, n)) });
                const regression = await fit('knn-regression', data.y);
                const classification = await fit('knn-classification', data.category);
                const reg = await measure(gpu, () => regression.predict(query));
                const cls = await measure(gpu, () => classification.predict(query));
                const cloud = await gpu.upload(xy, 2);
                const db = await measure(
                    gpu,
                    async () => (await gpu.run({ algorithm: 'dbscan', input: cloud, parameters })).output!,
                );
                const maxError = ref.means.reduce((error, y, i) => Math.max(error, Math.abs(reg.values[i] - y)), 0);
                const wrongClass = ref.classes.filter((y, i) => y !== cls.values[i]).length;
                const wrongCluster = density.labels.filter((id, i) => id !== db.values[i]).length;
                const rmse = Math.sqrt(
                    ref.means.reduce((sum, _, i) => sum + (reg.values[i] - data.y[n + i]) ** 2, 0) / queries,
                );
                const accuracy = ref.classes.filter((_, i) => cls.values[i] === data.category[n + i]).length / queries;
                if (
                    !(maxError <= 0.00005) ||
                    wrongClass ||
                    wrongCluster ||
                    reg.control ||
                    cls.control ||
                    db.control !== 4
                )
                    throw new Error(
                        JSON.stringify({
                            maxError,
                            wrongClass,
                            wrongCluster,
                            control: [reg.control, cls.control, db.control],
                        }),
                    );
                return {
                    n,
                    queries,
                    k,
                    regressionMs: reg.ms,
                    classificationMs: cls.ms,
                    maxError,
                    wrongClass,
                    rmse,
                    accuracy,
                    dbscanRows: cloud.rows,
                    dbscanMs: db.ms,
                    clusters: density.count,
                    noise: density.labels.filter((v) => v < 0).length,
                    wrongCluster,
                };
            }),
        );
    }
    return results;
}

test('neighborhood benchmark', gpuCase(runWebGpuCases), 600_000);
