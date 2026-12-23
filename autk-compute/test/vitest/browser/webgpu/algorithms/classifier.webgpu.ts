import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
// Third-party supervised learning through the built package, without private runtime imports.
import {
    AutkComputeEngine,
    ComputeModel,
    registerAlgorithm,
    unregisterAlgorithm,
    type GpuAlgorithmDefinition,
} from '@urban-toolkit/autk-compute';
import type { FeatureCollection } from 'geojson';

const classifier: GpuAlgorithmDefinition = {
    name: 'nearest-centroid-test',
    inputs: ['first', 'second'],
    requiresTarget: true,
    outputWidth: 1,
    validateModel(data, width) {
        if (data.centers?.length !== 2 * width) throw new Error('Expected two class centers.');
    },
    async execute({ gpu, input, target, fitted, gpuFitted, requested }) {
        const { rows, cols } = input;
        async function train() {
            if (!target) throw new Error('Missing class labels');
            const labels = await gpu.map({
                inputs: [target],
                rows,
                cols: 1,
                kind: 'u32',
                body: 'return select(2u, u32(x0[row]), x0[row]==0.0 || x0[row]==1.0);',
            });
            const groups = { labels, count: 2 };
            const counts = await gpu.read(await gpu.reduce(target, 'count', groups));
            if (!counts[0] || !counts[1] || counts[0] + counts[1] !== rows)
                throw new Error('Training needs both classes and only binary labels.');
            return gpu.reduce(input, 'mean', groups);
        }
        const centers =
            gpuFitted?.centers ?? (fitted ? await gpu.upload(Float32Array.from(fitted.centers), cols) : await train());
        const output =
            requested?.output === false ? undefined : await gpu.nearestNeighbors(input, { reference: centers });
        return { output, model: { centers } };
    },
};

async function runWebGpuCases() {
    registerAlgorithm(classifier);
    try {
        const engine = new AutkComputeEngine();
        const collection: FeatureCollection<null> = {
            type: 'FeatureCollection',
            features: Array.from({ length: 2048 }, (_, i) => ({
                type: 'Feature',
                geometry: null,
                properties: { x: (i % 2) * 6, z: (i % 2) * 2 + (i % 4 < 2 ? -1 : 1), label: i % 2 },
            })),
        };
        const params = {
            algorithm: classifier.name,
            attributes: { second: 'z', first: 'x' },
            target: 'label',
            collection,
            resultField: 'classification',
        };
        await engine.workspace(async (gpu) => {
            const input = await gpu.upload(new Float32Array([0, -1, 6, 1, 0, 1, 6, 3]), 2);
            const target = await gpu.upload(new Float32Array([0, 1, 0, 1]));
            const model = await gpu.fit({ algorithm: classifier.name, input, target });
            const before = gpu.readbacks.bytesRead;
            const predicted = await model.predict(input);
            if (gpu.readbacks.bytesRead !== before || before !== 8)
                throw new Error('Only class counts should reach the CPU during training.');
            if ((await gpu.read(predicted)).join() !== '0,1,0,1') throw new Error('Incorrect device predictions.');
        });
        const trained = await engine.fit(params);
        const snapshot = JSON.parse(JSON.stringify(trained));
        if (snapshot.data.centers.join() !== '0,0,6,2') throw new Error('Incorrect centroids or binding order');
        const restored = ComputeModel.fromJSON(snapshot);
        const heldOut: FeatureCollection<null> = {
            type: 'FeatureCollection',
            features: Array.from({ length: 513 }, (_, i) => ({
                type: 'Feature',
                geometry: null,
                autkId: 1000 - i,
                properties: { x: (i % 9) - 1, z: (i % 11) - 4, compute: { original: i } },
            })),
        };
        // The bisector is 3x + z = 10. A tie belongs to the first class.
        const result = await restored.predict(heldOut);
        if (result.features.length !== heldOut.features.length) throw new Error('Missing predictions');
        result.features.forEach((f, i) => {
            const { x, z, compute } = heldOut.features[i].properties!;
            const actual = f.properties!.compute;
            if (
                actual.classification !== Number(3 * x + z > 10) ||
                actual.original !== i ||
                Reflect.get(f, 'autkId') !== 1000 - i ||
                'classification' in compute
            )
                throw new Error('Unexpected prediction or identity at row ' + i);
        });
        const invalid = { ...collection, features: collection.features.filter((_, i) => i % 2 === 0) };
        try {
            await engine.fit({ ...params, collection: invalid });
            throw new Error('Accepted an empty class');
        } catch (error) {
            if (!String(error).includes('both classes')) throw error;
        }
        return { training: collection.features.length, heldOut: result.features.length, errors: 0 };
    } finally {
        unregisterAlgorithm(classifier.name);
    }
}

test('classifier', gpuCase(runWebGpuCases));
