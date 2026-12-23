import { ensureAutkIds } from '@urban-toolkit/autk-core';
import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../../../../test/fixtures/webgpu';
import '../../../../../../fixtures/gpu-errors';
import { GpuWorkspace } from '../../../../../../../src';

test('separate geometry and sequence uploads compose by ID without host readback', gpuCase(async () => {
    const high = 2 ** 42 + 9;
    const sites = ensureAutkIds({
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', autkId: 0, geometry: null, properties: { curve: [], days: [[2, 7]] } },
            { type: 'Feature', autkId: high, geometry: { type: 'GeometryCollection', geometries: [
                { type: 'LineString', coordinates: [[1, 2, 3], [4, 5, 6]] },
                { type: 'Point', coordinates: [7, 8] },
            ] }, properties: { curve: [[1, 2], [3, 4]], days: [] } },
            { type: 'Feature', autkId: 13, geometry: { type: 'Point', coordinates: [9, 8] },
                properties: { curve: [[4, 9]], days: [[1, 2], [4, 8]] } },
        ],
    });
    await GpuWorkspace.run(async gpu => {
        const reversed = { ...sites, features: [...sites.features].reverse() };
        const days = { type: 'timeseries', irregular: true } as const;
        const curve = { type: 'matrix', rows: 'auto', cols: 2 } as const;
        const shape = { type: 'geometry' } as const;
        const a = await gpu.uploadFields(sites, { days });
        const b = await gpu.uploadFields(reversed, { shape, curve });
        const c = await gpu.uploadFields(sites, { shape, curve });
        const result = await gpu.gpgpuPipeline({
            inputs: { days, shape, curve },
            fields: { ...a, ...b },
            async execute({ inputs }) { return { outputs: inputs }; },
        });
        expect(gpu.readbacks.reads).toBe(0);
        for (const fields of [result.outputs, { ...b, ...a }, { ...a, ...b }]) {
            const restored = await gpu.readFieldsById(fields);
            for (const f of sites.features) {
                expect(restored.get(f.autkId!)).toEqual({ ...f.properties, shape: f.geometry });
            }
        }
        const data = await gpu.mapRows({ inputs: [b.curve.data], cols: 2, body: 'return x0[col] * 2.0;' });
        const computed = await gpu.readFieldsById({ ...a, curve: { ...b.curve, data } });
        expect(computed.get(sites.features[1].autkId)?.curve).toEqual([[2, 4], [6, 8]]);
        expect(computed.get(sites.features[0].autkId)?.curve).toEqual([]);
        const empty = await gpu.uploadFields({
            ...sites, features: reversed.features.map(f => ({ ...f, geometry: null, properties: { curve: [] } })),
        }, { shape, curve });
        const blank = await gpu.readFieldsById({ ...a, ...empty });
        expect(blank.get(sites.features[0].autkId)).toEqual({ shape: null, curve: [], days: [[2, 7]] });
        const mismatched = await gpu.uploadFields({
            ...sites, features: reversed.features.map(f => f.autkId === 0 ? { ...f, autkId: 1 } : f),
        }, { curve });
        await expect(gpu.readFieldsById({ ...a, ...mismatched })).rejects.toThrow(/Incompatible feature sets/);
        await expect(gpu.readFieldsById({ mixed: { ...c.shape, points: b.shape.points } })).rejects.toThrow(/layout/);
        await expect(gpu.readFieldsById({ mixed: { ...b.curve, data: c.curve.data } })).rejects.toThrow(/layout/);
    });
    return { status: 'passed' };
}));
