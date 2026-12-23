import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
// Exercise the built package as an application would. Run npm run build -w autk-compute first.
import { AutkComputeEngine, GpuWorkspace, type AlgorithmParams } from '@urban-toolkit/autk-compute';
import type { FeatureCollection } from 'geojson';

type Row = { x: number; z: number; y: number };
const fields = ['x', 'z'] as const;
const engine = new AutkComputeEngine();

function dataset(n: number): FeatureCollection<null, Row> {
    // Eight separated groups in two bands. Binary fractions isolate arithmetic error from input conversion.
    let state = 132;
    const jitter = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return (state >>> 24) / 256 - 0.5;
    };
    return {
        type: 'FeatureCollection',
        features: Array.from({ length: n }, (_, i) => {
            const x = 4 * (i % 8) + jitter(),
                z = 40 * (i % 2) + jitter();
            return {
                type: 'Feature',
                geometry: null,
                autkId: n - i,
                properties: { x, z, y: 3 + 2 * x - 4 * z + jitter() },
            };
        }),
    };
}

function moments(values: number[]) {
    const count = values.length;
    const mean = values.reduce((a, b) => a + b, 0) / count;
    const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / count;
    return {
        count,
        mean,
        variance,
        standardDeviation: Math.sqrt(variance),
        min: values.reduce((a, b) => Math.min(a, b)),
        max: values.reduce((a, b) => Math.max(a, b)),
    };
}

// Float64 closed-form solution for two predictors, independent of the GPU's QR implementation.
function regress(rows: Row[]) {
    const n = rows.length;
    const mean = (key: keyof Row) => rows.reduce((sum, r) => sum + r[key], 0) / n;
    const mx = mean('x'),
        mz = mean('z'),
        my = mean('y');
    let xx = 0,
        xz = 0,
        zz = 0,
        xy = 0,
        zy = 0,
        yy = 0;
    for (const row of rows) {
        const x = row.x - mx,
            z = row.z - mz,
            y = row.y - my;
        xx += x * x;
        xz += x * z;
        zz += z * z;
        xy += x * y;
        zy += z * y;
        yy += y * y;
    }
    const det = xx * zz - xz * xz;
    const a = (xy * zz - zy * xz) / det,
        b = (zy * xx - xy * xz) / det;
    const intercept = my - mx * a - mz * b;
    const predictions = rows.map((r) => intercept + a * r.x + b * r.z);
    const error = rows.reduce((s, r, i) => s + (predictions[i] - r.y) ** 2, 0);
    return { predictions, coefficients: [a, b], intercept, rmse: Math.sqrt(error / n), rSquared: 1 - error / yy };
}

function cluster(rows: Row[], k: number, seed: number) {
    const pool = [...rows];
    const centers = Array.from({ length: k }, (_, c) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const index = c + Math.floor((seed / 2 ** 32) * (pool.length - c));
        const { x, z } = pool[index];
        pool[index] = pool[c];
        return [x, z];
    });
    const labels = new Uint32Array(rows.length);
    const assign = () => {
        let inertia = 0;
        rows.forEach(({ x, z }, i) => {
            let best = Infinity;
            for (let c = 0; c < k; c++) {
                const distance = (x - centers[c][0]) ** 2 + (z - centers[c][1]) ** 2;
                if (distance < best) {
                    best = distance;
                    labels[i] = c;
                }
            }
            inertia += best;
        });
        return inertia;
    };
    for (let iterations = 1; iterations <= 100; iterations++) {
        assign();
        const sums = centers.map(() => [0, 0, 0]);
        rows.forEach((r, i) => {
            const sum = sums[labels[i]];
            sum[0] += r.x;
            sum[1] += r.z;
            sum[2]++;
        });
        let movement = 0;
        sums.forEach(([x, z, n], c) => {
            if (!n) return;
            movement = Math.max(movement, Math.hypot(x / n - centers[c][0], z / n - centers[c][1]));
            centers[c] = [x / n, z / n];
        });
        if (movement <= 1e-4) return { labels, centers: centers.flat(), inertia: assign(), iterations };
    }
    throw new Error('CPU reference did not converge');
}

function maxError(actual: ArrayLike<number>, expected: ArrayLike<number>, tolerance = 1e-4) {
    if (actual.length !== expected.length) throw new Error('Different result lengths');
    let error = 0;
    for (let i = 0; i < actual.length; i++) error = Math.max(error, Math.abs(actual[i] - expected[i]));
    if (!(error <= tolerance)) throw new Error(`Maximum error ${error} exceeds ${tolerance}`);
    return error;
}

// Keep first use separate. Only the first case in the browser pays for shared device acquisition.
async function measure<T>(run: () => T | Promise<T>, repetitions = 1) {
    const start = performance.now();
    let result = await run();
    const firstMs = performance.now() - start;
    const samples = [];
    for (let i = 0; i < 5; i++) {
        const before = performance.now();
        for (let j = 0; j < repetitions; j++) result = await run();
        samples.push((performance.now() - before) / repetitions);
    }
    const medianMs = [...samples].sort((a, b) => a - b)[2];
    return { result, timing: { firstMs, medianMs, samples } };
}

async function compare<T, A extends string>(
    params: AlgorithmParams<null> & { algorithm: A },
    reference: () => T,
    check: (gpu: Awaited<ReturnType<typeof engine.run<null, A>>>, cpu: T) => Record<string, number>,
) {
    const gpu = await measure(() => engine.run(params));
    const rows = params.collection.features;
    const cpu = await measure(reference, rows.length < 2000 ? 50 : 3);
    const accuracy = check(gpu.result, cpu.result);
    // Time the same definition with preloaded inputs and a shared workspace. Include final readback
    // so pending queue work cannot masquerade as a fast result. This is wall time, not shader time.
    const packed = Float32Array.from(rows.flatMap((f) => [f.properties!.x, f.properties!.z]));
    const response = params.target ? Float32Array.from(rows, (f) => f.properties!.y) : undefined;
    const resident = await GpuWorkspace.run(async (workspace) => {
        const input = await workspace.upload(packed, 2);
        const target = response ? await workspace.upload(response) : undefined;
        const timing = await measure(async () => {
            const result = await workspace.run({
                algorithm: params.algorithm,
                input,
                target,
                attributes: fields,
                parameters: params.parameters,
            });
            if (result.output) {
                const values = await workspace.read(result.output);
                workspace.release(result.output);
                return values;
            }
            if (!result.summary) throw new Error('Expected resident summary');
            const { min, max, mean, variance, standardDeviation } = result.summary;
            const matrices = [min, max, mean, variance, standardDeviation];
            const values = await Promise.all(matrices.map((m) => workspace.read(m)));
            matrices.forEach((m) => workspace.release(m));
            return values;
        });
        return { ...timing.timing, ...workspace.readbacks, runs: 6 };
    });
    return { algorithm: params.algorithm, ...params.parameters, gpu: gpu.timing, resident, cpu: cpu.timing, accuracy };
}

// Compare the same end-to-end task, including input extraction and the final labels.
// Intercept the browser boundary to include pipeline transfers outside workspace helpers.
async function compareComposition(collection: FeatureCollection<null, Row>) {
    const originalRead = GPUBuffer.prototype.mapAsync;
    const originalWrite = GPUQueue.prototype.writeBuffer;
    const budget = { reads: 0, bytesRead: 0, writes: 0, bytesWritten: 0 };
    GPUBuffer.prototype.mapAsync = function (mode, offset, size) {
        if (mode === GPUMapMode.READ) {
            budget.reads++;
            budget.bytesRead += size ?? this.size - (offset ?? 0);
        }
        return originalRead.call(this, mode, offset, size);
    };
    GPUQueue.prototype.writeBuffer = function (buffer, offset, data, from, size) {
        const unit = 'BYTES_PER_ELEMENT' in data ? Number(data.BYTES_PER_ELEMENT) : 1;
        budget.writes++;
        budget.bytesWritten += size === undefined ? data.byteLength - (from ?? 0) * unit : size * unit;
        return Reflect.apply(originalWrite, this, [buffer, offset, data, from, size]);
    };
    const run = async (task: () => Promise<ArrayLike<number>>) => {
        for (const key of Object.keys(budget) as (keyof typeof budget)[]) budget[key] = 0;
        const result = await measure(task);
        return { ...result, transfers: { ...budget, runs: result.timing.samples.length + 1 } };
    };
    try {
        const parameters = { k: 2, seed: 42 };
        const host = await run(async () => {
            const scaled = await engine.run({ algorithm: 'standardize', collection, attributes: fields });
            const clustered = await engine.run({
                algorithm: 'kmeans',
                collection: scaled.collection,
                attributes: ['compute.x_z', 'compute.z_z'],
                parameters,
            });
            return clustered.collection.features.map((f) => f.properties!.compute.kmeans);
        });
        const resident = await run(() =>
            engine.workspace(async (gpu) => {
                const data = new Float32Array(collection.features.length * 2);
                collection.features.forEach(({ properties }, i) => {
                    data[2 * i] = properties.x;
                    data[2 * i + 1] = properties.z;
                });
                const input = await gpu.upload(data, 2);
                const scaled = await gpu.run({ algorithm: 'standardize', input });
                const clusters = await gpu.run({ algorithm: 'kmeans', input: scaled.output!, parameters });
                return gpu.read(clusters.output!);
            }),
        );
        const labelError = maxError(host.result, resident.result, 0);
        if (resident.transfers.bytesRead >= host.transfers.bytesRead)
            throw new Error('Unexpected intermediate readbacks');
        return {
            labelError,
            host: { ...host.timing, ...host.transfers },
            resident: { ...resident.timing, ...resident.transfers },
        };
    } finally {
        GPUBuffer.prototype.mapAsync = originalRead;
        GPUQueue.prototype.writeBuffer = originalWrite;
    }
}

async function runWebGpuCases() {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No GPU adapter');
    const results = [];
    // Fixed seeds put one initial centroid in each group to control the iteration count across sizes.
    for (const [n, seed8] of [
        [1025, 43],
        [16385, 824],
        [65537, 1054],
    ]) {
        const collection = dataset(n);
        const rows = collection.features.map((f) => f.properties);
        const base = { collection, attributes: fields };
        const stats = () => fields.map((field) => moments(rows.map((r) => r[field])));
        const summary = await compare({ ...base, algorithm: 'descriptive-statistics' }, stats, (gpu, cpu) => ({
            maxAbsolute: Math.max(
                ...fields.map((key, i) => {
                    const actual = gpu.statistics![key];
                    const keys = Object.keys(cpu[i]) as (keyof typeof actual)[];
                    return maxError(
                        keys.map((k) => actual[k]),
                        keys.map((k) => cpu[i][k]),
                    );
                }),
            ),
        }));
        const scale = await compare(
            { ...base, algorithm: 'standardize' },
            () => {
                const columns = stats();
                return rows.flatMap((r) =>
                    fields.map((key, i) => (r[key] - columns[i].mean) / columns[i].standardDeviation),
                );
            },
            (gpu, cpu) => ({
                maxAbsolute: maxError(
                    gpu.collection.features.flatMap((f) => [f.properties!.compute.x_z, f.properties!.compute.z_z]),
                    cpu,
                    1e-5,
                ),
            }),
        );
        const regression = await compare(
            { ...base, algorithm: 'linear-regression', target: 'y', resultField: 'p' },
            () => regress(rows),
            (gpu, cpu) => {
                const data = gpu.model!.data;
                return {
                    prediction: maxError(
                        gpu.collection.features.map((f) => f.properties!.compute.p),
                        cpu.predictions,
                    ),
                    parameters: maxError(
                        [...data.coefficients, ...data.intercept],
                        [...cpu.coefficients, cpu.intercept],
                    ),
                    metrics: maxError(
                        [Number(gpu.metrics.rmse), Number(gpu.metrics.rSquared)],
                        [cpu.rmse, cpu.rSquared],
                        1e-5,
                    ),
                };
            },
        );
        const clusters = [];
        for (const [k, seed] of [
            [2, 1],
            [8, seed8],
        ]) {
            clusters.push(
                await compare(
                    { ...base, algorithm: 'kmeans', parameters: { k, seed }, resultField: 'label' },
                    () => cluster(rows, k, seed),
                    (gpu, cpu) => {
                        if (!gpu.metrics.converged || gpu.metrics.iterations !== cpu.iterations)
                            throw new Error('Convergence mismatch');
                        return {
                            iterations: cpu.iterations,
                            labels: maxError(
                                gpu.collection.features.map((f) => f.properties!.compute.label),
                                cpu.labels,
                                0,
                            ),
                            center: maxError(gpu.model!.data.centroids, cpu.centers),
                            relativeInertia: maxError([Number(gpu.metrics.inertia) / cpu.inertia], [1], 1e-5),
                        };
                    },
                ),
            );
        }
        results.push({
            n,
            composition: await compareComposition(collection),
            cases: [summary, scale, regression, ...clusters],
        });
    }
    return { vendor: adapter.info.vendor, architecture: adapter.info.architecture, results };
}

test('analytics benchmark', gpuCase(runWebGpuCases), 600_000);
