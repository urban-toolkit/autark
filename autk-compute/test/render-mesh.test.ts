import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayerGeometry } from '@urban-toolkit/autk-core';
import { ComputeRender } from '../src/compute-render';
import type { LayerMeshData } from '../src/types-render';

beforeEach(() => {
    vi.stubGlobal('GPUBufferUsage', { VERTEX: 1, INDEX: 2, UNIFORM: 4, COPY_DST: 8 });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const collection = { type: 'FeatureCollection' as const, features: [] };
const featureMeta = [{ layerTypeIndex: 0, objectIndex: 0 }];

describe('render mesh uploads', () => {
    for (const type of ['polygons', 'polylines'] as const) {
        it.each([3, 6, 9])(`keeps ${type} with %i vertices planar and rebases multipart indices`, vertexCount => {
            const render = new ComputeRender();
            const upload = vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
            const positions = Float32Array.from({ length: vertexCount * 2 }, (_, i) => i + 1);
            const geometry: LayerGeometry = { position: positions, indices: new Uint32Array([0, 1, 2]), featureIndex: 0 };
            const mesh: LayerMeshData = { layer: { id: 'planar', type, collection }, layerIndex: 0, geometries: [geometry, geometry] };
            const expected = Array.from({ length: 2 }, () => Array.from({ length: vertexCount }, (_, i) => [positions[i * 2], positions[i * 2 + 1], 0]).flat()).flat();

            const draws = render['uploadLayerToGpu']({} as GPUDevice, mesh, featureMeta, []);
            expect(draws).toHaveLength(1);
            expect(draws[0].indexCount).toBe(6);
            expect(upload.mock.calls[0][3]).toEqual(new Float32Array(expected));
            expect(upload.mock.calls[1][3]).toEqual(new Uint32Array([0, 1, 2, vertexCount, vertexCount + 1, vertexCount + 2]));
            const objectPositions = upload.mock.calls[0][3];
            const objectIndices = upload.mock.calls[1][3];
            upload.mockClear();
            render['uploadMergedLayerToGpu']({} as GPUDevice, mesh, 0, []);
            expect(upload.mock.calls[0][3]).toEqual(objectPositions);
            expect(upload.mock.calls[1][3]).toEqual(objectIndices);
        });
    }

    it('preserves building XYZ positions and rebases indices by three coordinates per vertex', () => {
        const render = new ComputeRender();
        const upload = vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
        const geometry: LayerGeometry = { position: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), indices: new Uint32Array([0, 1, 2]), featureIndex: 0 };
        render['uploadLayerToGpu']({} as GPUDevice, {
            layer: { id: 'buildings', type: 'buildings', collection }, layerIndex: 0, geometries: [geometry, geometry],
        }, featureMeta, []);
        expect(upload.mock.calls[0][3]).toEqual(new Float32Array([...geometry.position, ...geometry.position]));
        expect(upload.mock.calls[1][3]).toEqual(new Uint32Array([0, 1, 2, 3, 4, 5]));
    });

    it.each(['objects', 'classes'] as const)('skips unindexed chunks and empty features for %s', aggregation => {
        const render = new ComputeRender();
        const upload = vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
        const mesh: LayerMeshData = {
            layer: { id: 'empty', type: 'polygons', collection }, layerIndex: 0,
            geometries: [{ position: new Float32Array([1, 2, 3, 4]), indices: new Uint32Array(0), featureIndex: 0 }],
        };
        const empty = aggregation === 'objects'
            ? render['uploadLayerToGpu']({} as GPUDevice, mesh, featureMeta, [])
            : render['uploadMergedLayerToGpu']({} as GPUDevice, mesh, 0, []);
        expect(empty).toEqual([]);
        expect(upload).not.toHaveBeenCalled();
        mesh.geometries.push({ position: new Float32Array([10, 20, 30, 40, 50, 60]), indices: new Uint32Array([0, 1, 2]), featureIndex: 0 });
        if (aggregation === 'objects') render['uploadLayerToGpu']({} as GPUDevice, mesh, featureMeta, []);
        else render['uploadMergedLayerToGpu']({} as GPUDevice, mesh, 0, []);
        expect(upload.mock.calls[0][3]).toEqual(new Float32Array([10, 20, 0, 30, 40, 0, 50, 60, 0]));
        expect(upload.mock.calls[1][3]).toEqual(new Uint32Array([0, 1, 2]));
    });

    it.each(['polygons', 'buildings'] as const)('rejects malformed %s positions before uploading buffers', type => {
        const render = new ComputeRender();
        const upload = vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
        const mesh: LayerMeshData = {
            layer: { id: 'invalid', type, collection }, layerIndex: 0,
            geometries: [{ position: new Float32Array(5), indices: new Uint32Array([0, 1, 2]), featureIndex: 0 }],
        };
        expect(() => render['uploadLayerToGpu']({} as GPUDevice, mesh, featureMeta, [])).toThrow(/invalid position data/);
        expect(upload).not.toHaveBeenCalled();
    });
});
