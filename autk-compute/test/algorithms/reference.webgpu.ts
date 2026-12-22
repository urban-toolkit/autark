import { AutkComputeEngine, ComputeModel, type AlgorithmParameters } from '../../src';
import ref from './reference.json';

function sites(x: number[][]) {
    return {
        type: 'FeatureCollection' as const,
        features: x.map(([a, b], i) => ({
            type: 'Feature' as const,
            autkId: 17 + 3 * i,
            geometry: null,
            properties: { a, b, target: ref.y[i], label: ref.label[i] },
        })),
    };
}

export async function runWebGpuCases() {
    const engine = new AutkComputeEngine();
    const collection = sites(ref.x);
    const query = sites(ref.query);
    const attributes = ['a', 'b'];
    const errors: Record<string, number> = {};
    function compare(name: string, actual: ArrayLike<number>, expected: number[], tol = 1e-5) {
        if (actual.length !== expected.length) throw new Error(name + ' length mismatch');
        const error = Math.max(...expected.map((v, i) => Math.abs(actual[i] - v)));
        if (!(error <= tol)) throw new Error(name + ' maximum error ' + error);
        errors[name] = error;
    }
    const stats = (await engine.run({ algorithm: 'descriptive-statistics', collection, attributes })).statistics!;
    compare(
        'descriptive-statistics',
        (['min', 'max', 'mean', 'variance', 'standardDeviation'] as const).flatMap((key) =>
            attributes.map((a) => stats[a][key]),
        ),
        ref.stats.flat(),
    );
    async function predictions(algorithm: string, parameters: AlgorithmParameters = {}, target?: string) {
        const model = await engine.fit({ algorithm, collection, attributes, parameters, target });
        const saved = ComputeModel.fromJSON(JSON.parse(JSON.stringify(model)));
        const result = await saved.predict(query);
        const columns = saved.toJSON().columns;
        return result.features.flatMap((f) => columns.map((c) => Number(f.properties!.compute[c])));
    }
    compare('standardize', await predictions('standardize'), ref.z.flat());
    compare('linear-regression', await predictions('linear-regression', {}, 'target'), ref.linear);
    compare('knn-regression', await predictions('knn-regression', {}, 'target'), ref.knn);
    compare('knn-classification', await predictions('knn-classification', {}, 'label'), ref.votes, 0);
    const scores = await predictions('pca');
    for (let j = 0; j < 2; j++) {
        if (scores[j] * ref.pca[0][j] < 0) for (let i = j; i < scores.length; i += 2) scores[i] *= -1;
    }
    compare('pca', scores, ref.pca.flat());
    compare(
        'eigenvalues',
        (await engine.fit({ algorithm: 'pca', collection, attributes })).data.explainedVariance,
        ref.eigen,
    );
    const cluster = async (algorithm: string, parameters: AlgorithmParameters, expected: number[]) => {
        const result = await engine.run({ algorithm, parameters, collection, attributes, resultField: 'cluster' });
        const labels = result.collection.features.map((f) => Number(f.properties!.compute.cluster));
        // Compare partitions independently of the numerical cluster IDs, preserving noise.
        const canonical = (a: number[]) => a.map((x) => (x === -1 ? -1 : a.indexOf(x)));
        compare(algorithm, canonical(labels), canonical(expected), 0);
        if (algorithm === 'kmeans') compare('inertia', [Number(result.metrics.inertia)], [ref.inertia], 1e-4);
    };
    await cluster('kmeans', { k: 3, seed: 42 }, ref.kmeans);
    await cluster('dbscan', { eps: 0.45, minSamples: 5 }, ref.dbscan);
    const ids = collection.features.map((f) => f.autkId);
    const neighbors = new Map(ids.map((id, i) => [id, ids.filter((_, j) => Math.abs(i - j) === 1)]));
    const { metrics } = await engine.run({
        algorithm: 'moran-i',
        attributes: ['a'],
        collection,
        weights: { neighbors },
    });
    compare('moran-i', [Number(metrics.moranI)], [ref.moran], 1e-6);
    compare('min-max', await predictions('min-max'), ref.scaled.flat());
    compare('ridge-regression', await predictions('ridge-regression', { alpha: 4 }, 'target'), ref.ridge);
    compare('kde', await predictions('kde', { bandwidth: 0.65 }), ref.kde);
    const summary = await engine.run({ algorithm: 'correlation-matrix', collection, attributes });
    compare('correlation-matrix', summary.matrices!.correlation.data, ref.correlation.flat());
    compare(
        'logistic-regression',
        await predictions('logistic-regression', { output: 'probability' }, 'label'),
        ref.probability,
        1e-5,
    );
    for (const single of [true, false]) {
        const algorithm = single ? 'shortest-path' : 'multi-source-shortest-path';
        const vertices = sites(ref.graph.map((_, i) => [Number(i === 0 || (!single && i === 5)), 0]));
        const id = (i: number) => vertices.features[i].autkId;
        const links = new Map(
            ref.graph.map((edges, i) => [id(i), edges.map(([j, weight]) => ({ id: id(j), weight }))]),
        );
        const paths = await engine.run({
            algorithm,
            collection: vertices,
            attributes: ['a'],
            weights: { neighbors: links },
        });
        compare(
            algorithm,
            paths.collection.features.map((f) => Number(f.properties!.compute.distance)),
            single ? ref.shortest : ref.multi,
            0,
        );
        compare(
            algorithm + '-predecessor',
            paths.matrices!.predecessor.data,
            single ? [0, 2, 0, 1, 3, 7, 7] : [0, 2, 0, 1, 5, 5, 7],
            0,
        );
    }
    return { passed: ['scientific-reference'], errors };
}
