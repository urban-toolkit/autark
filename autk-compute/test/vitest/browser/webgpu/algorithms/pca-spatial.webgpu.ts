import { getFeatureIds, type AutkId } from '@urban-toolkit/autk-core';
import { rejects } from '../../../../fixtures/assertions';
import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
import { AutkComputeEngine, ComputeModel, ComputePipelineModel, type GpuMatrix, type SpatialNeighbor } from '../../../../../src';

function close(actual: number, expected: number, tolerance = 1e-5) {
    if (!(Math.abs(actual - expected) <= tolerance)) throw new Error('Expected ' + expected + ' got ' + actual);
}


async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    const ids = [70, 11, 9, 43];
    const collection = {
        type: 'FeatureCollection' as const,
        features: ids.map((autkId, i) => ({
            type: 'Feature' as const,
            autkId,
            geometry: { type: 'Point' as const, coordinates: [10_000_000 + [0, 0.25, 1, 1.25][i], 0] },
            properties: { x: i + 1, y: 2 * i + 2, c: 1 },
        })),
    };
    const params = { algorithm: 'pca' as const, collection, attributes: ['x', 'y'], parameters: { components: 1 } };
    const projected = await engine.run(params);
    const data = projected.model!.data;
    close(data.mean[0], 2.5);
    close(data.components[0], 1 / Math.sqrt(5));
    close(data.components[1], 2 / Math.sqrt(5));
    close(data.explainedVariance[0], 25 / 3);
    close(data.explainedVarianceRatio[0], 1);
    projected.collection.features.forEach((f, i) => close(f.properties!.compute.pc1, (i - 1.5) * Math.sqrt(5)));
    const saved = ComputeModel.fromJSON(JSON.parse(JSON.stringify(projected.model)));
    const test = { ...collection, features: [collection.features[3]] };
    close((await saved.predict(test)).features[0].properties!.compute.pc1, 1.5 * Math.sqrt(5));
    const pipeline = await engine
        .pipeline([
            { algorithm: 'standardize' },
            { algorithm: 'pca', parameters: { components: 1 } },
            { algorithm: 'linear-regression', resultField: 'predicted' },
        ])
        .fit({ collection, attributes: ['x', 'y'], target: 'y' });
    const restored = ComputePipelineModel.fromJSON(JSON.parse(JSON.stringify(pipeline)));
    close((await restored.predict(test)).features[0].properties!.compute.predicted, 8);
    await rejects(() => engine.run({ ...params, outputColumns: ['a', 'b'] }), /result columns/);
    await rejects(() => engine.run({ ...params, parameters: { components: 3 } }), /components/);
    await rejects(() => engine.run({ ...params, collection: test }), /observations/);
    const constant = await engine.run({ ...params, attributes: ['c'] });
    close(constant.model!.data.explainedVarianceRatio[0], 0);
    const projectedOffset = await engine.fit({
        ...params,
        collection: {
            ...collection,
            features: collection.features.map((f, i) => ({ ...f, properties: { ...f.properties, x: 1e7 + i } })),
        },
    });
    const heldOut = { ...test, features: [{ ...test.features[0], properties: { x: 1e7 + 3, y: 8, c: 1 } }] };
    const projectedAgain = await ComputeModel.fromJSON(projectedOffset.toJSON()).transform(heldOut);
    close(projectedAgain.features[0].properties!.compute.pc1, 1.5 * Math.sqrt(5));
    const errors = await engine.workspace(async (gpu) => {
        const input = await gpu.upload(new Float32Array([1, 2, 2, 4, 3, 6, 4, 8]), 2);
        const model = await gpu.fit({ algorithm: 'pca', input, parameters: params.parameters });
        const scores = await model.transform(input);
        const again = await saved.predictGpu(gpu, input);
        const recovered = await gpu.uncenter(
            await gpu.multiply(scores, await gpu.transpose(model.data.components)),
            model.data.mean,
        );
        const covariance = await gpu.covariance(input);
        close(gpu.readbacks.reads, 0);
        for (const m of [scores, again.output!])
            (await gpu.read(m)).forEach((v, i) => close(v, (i - 1.5) * Math.sqrt(5)));
        (await gpu.read(recovered)).forEach((v, i) => close(v, (1 + Math.floor(i / 2)) * (1 + (i % 2))));
        (await gpu.read(covariance)).forEach((v, i) => close(v, [5, 10, 10, 20][i] / 3));
        let reconstruction = 0,
            orthogonality = 0;
        for (const n of [1, 2, 3, 4, 7, 12, 31, 64, 128]) {
            // Symmetric, indefinite, with distinct and repeated diagonal entries.
            const a = Float32Array.from({ length: n * n }, (_, i) => {
                const r = Math.floor(i / n),
                    c = i % n;
                return r === c ? (r % 5) - 2 : Math.sin((r + 1) * (c + 1)) * 0.25;
            });
            const x = await gpu.upload(a, n);
            const before = gpu.readbacks.reads;
            const { vectors, values } = await gpu.symmetricEigen(x);
            close(gpu.readbacks.reads, before);
            const v = await gpu.read(vectors),
                d = await gpu.read(values);
            for (let r = 0; r < n; r++) {
                if (r && d[r] > d[r - 1]) throw new Error('Unsorted eigenvalues');
                for (let c = 0; c < n; c++) {
                    let dot = 0,
                        sum = 0;
                    for (let j = 0; j < n; j++) {
                        dot += v[j * n + r] * v[j * n + c];
                        sum += v[r * n + j] * d[j] * v[c * n + j];
                    }
                    reconstruction = Math.max(reconstruction, Math.abs(sum - a[r * n + c]));
                    orthogonality = Math.max(orthogonality, Math.abs(dot - Number(r === c)));
                }
            }
            if (!(reconstruction < 0.0005 && orthogonality < 0.0001))
                throw new Error('Eigen errors at width ' + [n, reconstruction, orthogonality]);
        }
        return { reconstruction, orthogonality };
    });

    const [a, b, c, d] = getFeatureIds(collection);
    const neighbors = new Map<AutkId, readonly SpatialNeighbor[]>([
        [a, [b]],
        [b, [a, c]],
        [c, [b, d]],
        [d, [c]],
    ]);
    const base = { algorithm: 'moran-i', collection, attributes: ['x'] };
    const row = await engine.run({ ...base, weights: { neighbors } });
    close(Number(row.metrics.moranI), 0.4);
    close(Number((await engine.run({ ...base, weights: { neighbors, normalization: 'none' } })).metrics.moranI), 1 / 3);
    close(Number((await engine.run({ ...base, weights: { k: 1 } })).metrics.moranI), 0.6);
    close(
        Number(
            (
                await engine.run({
                    ...base,
                    collection: { ...collection, features: collection.features.slice().reverse() },
                    weights: { neighbors },
                })
            ).metrics.moranI,
        ),
        0.4,
    );
    await rejects(() => engine.run({ ...base, weights: { neighbors }, attributes: ['c'] }), /constant/);
    await rejects(() => engine.run({ ...base, weights: { k: 4 } }), /number of sites/);
    await rejects(() => engine.run(base), /weights/);
    await engine.workspace(async (gpu) => {
        const x = (await gpu.uploadFields(collection, { x: { type: 'scalar' } })).x.data;
        const w = await gpu.spatialWeights({ collection: { ...collection, features: collection.features.slice().reverse() }, neighbors });
        const lag = await gpu.spatialLag(x, w);
        const points = await gpu.upload(new Float32Array([0, 1, 5, 6]));
        const near = await gpu.spatialWeights({ points, k: 1 });
        close(gpu.readbacks.reads, 0);
        const result = await gpu.run({ algorithm: 'moran-i', input: x, weights: w });
        close(gpu.readbacks.bytesRead, 4);
        close((await gpu.read(result.metrics!.moranI as GpuMatrix))[0], 0.4);
        (await gpu.read(lag)).forEach((v, i) => close(v, [2, 2, 3, 3][i]));
        (await gpu.read(await gpu.spatialLag(await gpu.upload([1, 2, 3, 4]), near))).forEach((v, i) => close(v, [2, 1, 4, 3][i]));
        const weighted = new Map(neighbors);
        weighted.set(b, [a, { id: c, weight: 3 }]);
        weighted.set(d, []);
        const directed = await gpu.spatialWeights({ collection, neighbors: weighted });
        (await gpu.read(await gpu.spatialLag(x, directed))).forEach((v, i) => close(v, [2, 2.5, 3, 0][i]));
        const weightedResult = await gpu.run({ algorithm: 'moran-i', input: x, weights: directed });
        // Sum z_i lag_i = 0.75 - 0 + 0.25 + 0. The isolate still counts towards n.
        close((await gpu.read(weightedResult.metrics!.moranI as GpuMatrix))[0], 4 / 15);
        const invalidValues = await gpu.zeros(3);
        await rejects(() => gpu.spatialLag(points, { ...near, values: invalidValues }), /match/);
    });
    return {
        errors,
        passed: [
            'sample-covariance-and-symmetric-eigen',
            'pca-projection-model-and-pipeline',
            'spatial-lag-and-global-moran',
        ],
    };
}

test('pca spatial', gpuCase(runWebGpuCases));
