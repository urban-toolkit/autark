import { getFeatureIds } from '@urban-toolkit/autk-core';
import { test } from 'vitest';
import { gpuCase } from '../../../../../../../test/fixtures/webgpu';
import '../../../../../fixtures/gpu-errors';
import { ComputeGpgpu } from '../../../../../../src/pipelines/gpgpu/gpgpu';
import { getSharedGpuDevice } from '../../../../../../src/workspace/runtime/device-manager';
import type { GpgpuPipelineParams } from '../../../../../../src/pipelines/types';
import type { Geometry } from 'geojson';

async function runWebGpuCases() {
    const device = await getSharedGpuDevice();
    const collection: GpgpuPipelineParams['collection'] = { type: 'FeatureCollection', features: [1, 2].map(h => ({
        type: 'Feature', properties: { h }, geometry: { type: 'Point', coordinates: [0, 0] },
    })) };
    const cases: Array<{ name: string; globals: Partial<GpgpuPipelineParams<Geometry | null>>; body: string; expected: number[] }> = [];
    for (const length of [3000, 7648, 20000]) {
        cases.push({ name: `array-${length}`, globals: { uniformArrays: { weights: Array.from({ length }, (_, i) => i + 0.5) } },
            body: 'return h + weights[0] + weights[weights_length - 1u];', expected: [length + 1, length + 2] });
    }
    cases.push({ name: 'matrix-above-64KiB', globals: { uniformMatrices: { matrix: { data: Array.from({ length: 10000 }, (_, i) => [i, i + 0.5]), cols: 2 } } },
        body: 'return h + matrix[matrix_rows * matrix_cols - 1u];', expected: [10000.5, 10001.5] });
    cases.push({ name: 'mixed-scalar-array-matrix', globals: { uniforms: { scale: 3 }, uniformArrays: { weights: [0.5, 1.5, 2.5] }, uniformMatrices: { matrix: { data: [[4], [5, 6]], cols: 2 } } },
        body: 'return h * scale + weights[weights_length - 1u] + matrix[0] + matrix[1] + matrix[matrix_rows * matrix_cols - 1u];', expected: [15.5, 18.5] });
    cases.push({ name: 'unused-globals', globals: { uniformArrays: { unused: [1, 2] }, uniformMatrices: { matrix: { data: [[3, 4]], cols: 2 } } },
        body: 'return h;', expected: [1, 2] });
    cases.push({ name: 'scalar-only', globals: { uniforms: { scale: 2 } }, body: 'return h * scale;', expected: [2, 4] });
    cases.push({ name: 'empty-globals', globals: { uniformArrays: { empty: [] }, uniformMatrices: { matrix: { data: [], cols: 2 } } },
        body: 'return h + f32(empty_length + matrix_rows);', expected: [1, 2] });
    cases.push({ name: 'empty-feature-matrices-and-arrays', globals: {
        variableMapping: { h: 'properties.h', matrix: 'properties.matrix', values: 'properties.values' },
        attributeMatrices: { matrix: { rows: 'auto', cols: 2 } }, attributeArrays: { values: 0 },
    }, body: 'return h + f32(matrix_rows + values_length + matrix_cols) - 2.0;', expected: [1, 2] });
    cases.push({ name: 'mixed-empty-feature-matrices', globals: {
        collection: { type: 'FeatureCollection', features: [[], [[1, 2], [3]]].map((matrix, i) => ({
            type: 'Feature', properties: { h: i + 1, matrix }, geometry: null,
        })) },
        variableMapping: { h: 'properties.h', matrix: 'properties.matrix' },
        attributeMatrices: { matrix: { rows: 'auto', cols: 2 } },
    }, body: 'if (matrix_rows == 0u) { return h; } return h + matrix[0] + matrix[3];', expected: [1, 3] });
    const limit = device.limits.maxStorageBuffersPerShaderStage;
    const globals = Object.fromEntries(Array.from({ length: limit - 2 }, (_, i) => [`g${i}`, [i + 1]]));
    cases.push({ name: 'storage-binding-limit', globals: { uniformArrays: globals },
        body: `return h + ${Object.keys(globals).map(name => `${name}[0]`).join(' + ')};`,
        expected: [1, 2].map(h => h + (limit - 2) * (limit - 1) / 2) });
    const passed: string[] = [];
    const reordered = structuredClone(collection);
    const ids = [2 ** 40 + 13, 0];
    reordered.features.forEach((feature, i) => Object.assign(feature, { autkId: ids[i] }));
    const pending = new ComputeGpgpu().run({
        collection: reordered, variableMapping: { h: 'properties.h' }, wgslBody: 'return h * 3.0;', resultField: 'out',
    });
    reordered.features.reverse();
    reordered.features[0].properties!.h = 100;
    Object.assign(reordered.features[0], { autkId: 22 });
    const dispatched = await pending;
    dispatched.features.forEach((feature, i) => {
        if (Reflect.get(feature, 'autkId') !== ids[i] || feature.properties?.h !== i + 1 || feature.properties?.compute.out !== 3 * (i + 1)) {
            throw new Error('GPGPU results lost the association with the dispatched features');
        }
    });
    passed.push('gpgpu-session-ids-after-reordering');
    for (const test of cases) {
        device.pushErrorScope('validation');
        let values: number[];
        let validationError: GPUError | null;
        try {
            const result = await new ComputeGpgpu().run({ collection, variableMapping: { h: 'properties.h' },
                ...test.globals, wgslBody: test.body, resultField: 'out' });
            values = result.features.map(feature => feature.properties?.compute.out);
        } finally {
            validationError = await device.popErrorScope();
        }
        if (validationError) throw new Error(`${test.name}: GPU validation: ${validationError.message}`);
        if (JSON.stringify(values) !== JSON.stringify(test.expected)) {
            throw new Error(`${test.name}: expected ${JSON.stringify(test.expected)}, got ${JSON.stringify(values)}`);
        }
        passed.push(test.name);
    }
    try {
        await new ComputeGpgpu().run({ collection, variableMapping: { h: 'properties.h' }, uniformArrays: { ...globals, excess: [1] },
            wgslBody: 'return h;', resultField: 'out' });
        throw new Error('Excess storage bindings were not rejected');
    } catch (error) {
        if (!(error instanceof Error) || !error.message.includes(`requires ${limit + 1} storage buffers`)) throw error;
        passed.push('storage-binding-limit-exceeded');
    }
    try {
        // The GPU rejects this shader; run must reject with its message, not read back zeros.
        const result = await new ComputeGpgpu().run({ collection, variableMapping: { h: 'properties.h' },
            wgslBody: 'return h + undefined_gpu_symbol;', resultField: 'out' });
        throw new Error(`Invalid WGSL resolved with ${JSON.stringify(result.features.map(feature => feature.properties?.compute.out))}`);
    } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('GPU validation error') || !error.message.includes('undefined_gpu_symbol')) throw error;
        passed.push('gpu-validation-error-rejected');
    }
    const absentResult = await new ComputeGpgpu().run({
        collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: null }] },
        variableMapping: { road: 'geometry' }, wgslBody: 'return f32(road.kind + road.pointEnd - road.pointStart);', resultField: 'out',
    });
    if (absentResult.features[0].properties?.compute.out !== 0) throw new Error('Unexpected null geometry data');
    passed.push('null-only-geometry-buffer');

    const ring = [[0, 0], [10, 0], [0, 10], [0, 0]];
    const hole = [[1, 1], [1, 2], [2, 1], [1, 1]];
    const otherRing = ring.map(([x, y]) => [x + 20, y]);
    const polygonResult = await new ComputeGpgpu().run({
        collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: {
            type: 'MultiPolygon', coordinates: [[ring, hole], [otherRing]],
        } }] },
        variableMapping: { area: 'geometry' }, resultField: 'holes', wgslBody: `
            var holes = 0u;
            for (var p = area.index + 1u; p < area.next; p = area_node(p).next) {
                let polygon = area_node(p);
                for (var r = p + 2u; r < polygon.next; r = area_node(r).next) {
                    holes += 1u;
                }
            }
            return f32(holes);`,
    });
    if (polygonResult.features[0].properties?.compute.holes !== 1) throw new Error('Unexpected polygon hole count');
    passed.push('multipolygon-ring-ownership');
    const info = device.adapterInfo;
    return { passed, storageLimit: limit, adapter: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description } };
}

test('gpgpu', gpuCase(runWebGpuCases));

test('feature-set accessors respect membership order, row lengths and zero padding', gpuCase(async () => {
    const collection = {
        type: 'FeatureCollection' as const,
        features: [71, 42].map((autkId, i) => ({
            type: 'Feature' as const, geometry: null, autkId,
            properties: { series: [i + 1], image: i ? [[3, 4], [5]] : [[6]] },
        })),
    };
    const [a, b] = getFeatureIds(collection);
    const result = await new ComputeGpgpu().run({
        collection, variableMapping: {}, resultField: 'score',
        scope: { type: 'feature-set', set: {
            collection, variableMapping: { series: 'series', image: 'image' },
            attributeArrays: { series: 2 }, attributeMatrices: { image: { rows: 'auto', cols: 2 } },
            members: new Map([[a, [b]], [b, [a]]]),
        } },
        wgslBody: `
            var total = 0.0;
            for (var i = 0u; i < imageLength(0u); i++) { total += imageAt(0u, i); }
            return total + seriesAt(0u, 0u) + seriesAt(0u, 1u) + 10.0 * f32(imageLength(0u));`,
    });
    const scores = result.features.map(f => f.properties!.compute.score);
    if (scores[0] !== 54 || scores[1] !== 27) throw new Error('Feature-set scores: ' + scores);
    return { passed: ['structured-members'] };
}));
