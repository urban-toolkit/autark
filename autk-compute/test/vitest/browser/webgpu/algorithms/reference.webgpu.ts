import { ensureAutkIds } from '@urban-toolkit/autk-core';
import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
import { maxError } from '../../../../fixtures/assertions';
import { AutkComputeEngine, ComputeModel, type AlgorithmParameters } from '../../../../../src';
import ref from '../../../../fixtures/reference.json';

function sites(x: number[][], training = false) {
    return ensureAutkIds({
        type: 'FeatureCollection' as const,
        features: x.map(([a, b], i) => ({
            type: 'Feature' as const,
            autkId: i === 0 ? 0 : 2 ** 40 + 3 * i,
            geometry: null,
            properties: { a, b, ...(training ? { target: ref.y[i], label: ref.label[i] } : {}) },
        })),
    });
}

const engine = new AutkComputeEngine();
const attributes = ['a', 'b'];

async function predict(algorithm: string, parameters: AlgorithmParameters = {}, target?: string) {
    const model = await engine.fit({ algorithm, collection: sites(ref.x, true), attributes, parameters, target });
    const saved = ComputeModel.fromJSON<'numeric'>(JSON.parse(JSON.stringify(model)));
    const result = await saved.predict(sites(ref.query));
    const columns = saved.toJSON().columns;
    const values = result.features.flatMap(f => columns.map(c => Number(f.properties!.compute[c])));
    return { values, saved };
}

function estimator(expected: number[], parameters: AlgorithmParameters = {}, target?: string, tol = 1e-5) {
    return async (algorithm: string) => {
        const { values } = await predict(algorithm, parameters, target);
        return { maxError: maxError(values, expected, tol) };
    };
}

// Cluster IDs are arbitrary. Preserve the noise sentinel and compare membership.
function partition(labels: number[]) {
    const ids = new Map<number, number>();
    return labels.map(id => {
        if (!Number.isSafeInteger(id) || id < -1) throw new Error('Invalid cluster ID ' + id);
        if (id === -1) return id;
        if (!ids.has(id)) ids.set(id, ids.size);
        return ids.get(id)!;
    });
}

function clusters(expected: number[], parameters: AlgorithmParameters) {
    return async (algorithm: string) => {
        const result = await engine.run({ algorithm, parameters, collection: sites(ref.x), attributes, resultField: 'cluster' });
        const labels = result.collection.features.map(f => Number(f.properties!.compute.cluster));
        const membership = maxError(partition(labels), partition(expected), 0);
        if (algorithm === 'kmeans') {
            return { membership, inertia: maxError([Number(result.metrics.inertia)], [ref.inertia], 1e-4) };
        }
        return { membership };
    };
}

async function paths(algorithm: string) {
    const single = algorithm === 'shortest-path';
    const collection = sites(ref.graph.map((_, i) => [Number(i === 0 || (!single && i === 5)), 0]));
    const id = (i: number) => collection.features[i].autkId;
    const neighbors = new Map(ref.graph.map((edges, i) => [id(i), edges.map(([j, weight]) => ({ id: id(j), weight }))]));
    const result = await engine.run({ algorithm, collection, attributes: ['a'], weights: { neighbors } });
    const expected = single ? [0, 2, 0, 1, 3, null, null] : [0, 2, 0, 1, 5, 5, null];
    const predecessor = expected.map(parent => parent === null ? null : id(parent));
    const reversed = await engine.run({
        algorithm, collection: { ...collection, features: [...collection.features].reverse() },
        attributes: ['a'], weights: { neighbors },
    });
    const expectedById = new Map(predecessor.map((parent, i) => [id(i), parent]));
    expect(reversed.references?.predecessor).toEqual(expectedById);
    expect(result.matrices?.predecessor).toBeUndefined();
    expect(result.references?.predecessor).toEqual(expectedById);
    expect(result.collection.features.map(f => f.properties!.compute.predecessor)).toEqual(predecessor);
    return {
        distance: maxError(result.collection.features.map(f => Number(f.properties!.compute.distance)),
            single ? ref.shortest : ref.multi, 0),
    };
}

const references: Record<string, (algorithm: string) => Promise<object>> = {
    standardize: estimator(ref.z.flat()),
    'min-max': estimator(ref.scaled.flat()),
    'linear-regression': estimator(ref.linear, {}, 'target'),
    'ridge-regression': estimator(ref.ridge, { alpha: 4 }, 'target'),
    'logistic-regression': estimator(ref.probability, { output: 'probability' }, 'label'),
    'knn-regression': estimator(ref.knn, {}, 'target'),
    'knn-classification': estimator(ref.votes, {}, 'label', 0),
    kde: estimator(ref.kde, { bandwidth: 0.65 }),
    kmeans: clusters(ref.kmeans, { k: 3, seed: 42 }),
    dbscan: clusters(ref.dbscan, { eps: 0.45, minSamples: 5 }),
    'shortest-path': paths,
    'multi-source-shortest-path': paths,
    async pca(algorithm) {
        const { values, saved } = await predict(algorithm);
        // Eigenvector signs are arbitrary. Align each component using its largest reference score.
        for (let j = 0; j < 2; j++) {
            const pivot = ref.pca.reduce((p, row, i) => Math.abs(row[j]) > Math.abs(ref.pca[p][j]) ? i : p, 0);
            if (values[2 * pivot + j] * ref.pca[pivot][j] < 0) {
                for (let i = j; i < values.length; i += 2) values[i] *= -1;
            }
        }
        return {
            scores: maxError(values, ref.pca.flat()),
            eigenvalues: maxError(saved.data.explainedVariance, ref.eigen),
        };
    },
    async 'descriptive-statistics'(algorithm) {
        const result = await engine.run({ algorithm, collection: sites(ref.x), attributes });
        const keys = ['min', 'max', 'mean', 'variance', 'standardDeviation'] as const;
        const actual = keys.flatMap(key => attributes.map(a => result.statistics![a][key]));
        return { maxError: maxError(actual, ref.stats.flat()) };
    },
    async 'correlation-matrix'(algorithm) {
        const result = await engine.run({ algorithm, collection: sites(ref.x), attributes });
        return { maxError: maxError(result.matrices!.correlation.data, ref.correlation.flat()) };
    },
    async 'moran-i'(algorithm) {
        const collection = sites(ref.x);
        const ids = collection.features.map(f => f.autkId);
        const neighbors = new Map(ids.map((id, i) => [id, ids.filter((_, j) => Math.abs(i - j) === 1)]));
        const { metrics } = await engine.run({ algorithm, collection, attributes: ['a'], weights: { neighbors } });
        return { maxError: maxError([Number(metrics.moranI)], [ref.moran], 1e-6) };
    },
};

test('every built-in has an independent numerical reference', () => {
    expect(engine.listAlgorithms().map(def => def.name).sort()).toEqual(Object.keys(references).sort());
});

for (const [algorithm, check] of Object.entries(references)) {
    test(algorithm, gpuCase(async () => ({ passed: [algorithm], errors: await check(algorithm) })));
}
