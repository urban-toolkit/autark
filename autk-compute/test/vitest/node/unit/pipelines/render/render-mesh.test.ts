import type { AutkId } from '@urban-toolkit/autk-core';
import { applyCollectionChanges } from '@urban-toolkit/autk-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayerGeometry } from '@urban-toolkit/autk-core';
import { ComputeRender } from '../../../../../../src/pipelines/render/render';
import type { LayerMeshData } from '../../../../../../src/pipelines/render/types';

beforeEach(() => {
    vi.stubGlobal('GPUBufferUsage', { VERTEX: 1, INDEX: 2, UNIFORM: 4, COPY_DST: 8, STORAGE: 16 });
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const collection = { type: 'FeatureCollection' as const, features: [] };
const metadataFor = (...ids: number[]) => new Map(ids.map((id, objectIndex) =>
    [id as AutkId, { layerTypeIndex: 0, objectIndex }]));
const featureMeta = metadataFor(87);

describe('render mesh uploads', () => {
    for (const type of ['polygons', 'polylines'] as const) {
        it.each([3, 6, 9])(`keeps ${type} with %i vertices planar and rebases multipart indices`, vertexCount => {
            const render = new ComputeRender();
            const upload = vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
            const positions = Float32Array.from({ length: vertexCount * 2 }, (_, i) => i + 1);
            const geometry: LayerGeometry = { position: positions, indices: new Uint32Array([0, 1, 2]), autkId: 87 as AutkId };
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

    it('expands large line layers in aligned slices and releases temporary buffers', () => {
        const render = new ComputeRender();
        const buffers: { destroy: ReturnType<typeof vi.fn> }[] = [];
        vi.spyOn(render as any, 'createBuffer').mockImplementation(() => {
            const buffer = { destroy: vi.fn() };
            buffers.push(buffer);
            return buffer;
        });
        const mesh = render['triangulateLayer']({ id: 'long', type: 'polylines', collection: {
            type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
                geometry: { type: 'LineString', coordinates: Array.from({ length: 515 }, (_, i) => [i, i]) } }],
        } }, [0, 0], 0);
        const pass = { setPipeline: vi.fn(), setBindGroup: vi.fn(), dispatchWorkgroups: vi.fn(), end: vi.fn() };
        const group = vi.fn();
        const device = {
            limits: { minStorageBufferOffsetAlignment: 256, maxStorageBufferBindingSize: 256 * 60,
                maxComputeWorkgroupsPerDimension: 65535, maxBufferSize: 100000 },
            createComputePipeline: () => ({ getBindGroupLayout: vi.fn() }),
            createShaderModule: vi.fn(), createBindGroup: group,
            createCommandEncoder: () => ({ beginComputePass: () => pass, finish: vi.fn() }),
            queue: { submit: vi.fn() },
        } as unknown as GPUDevice;
        const created: GPUBuffer[] = [];
        const draws = render['uploadMergedLayerToGpu'](device, mesh, 0, created);
        expect(draws).toHaveLength(1);
        expect(pass.dispatchWorkgroups.mock.calls).toEqual([[4], [4], [1]]);
        expect(group.mock.calls[2][0].entries[2].resource).toMatchObject({ offset: 512 * 60, size: 3 * 60 });
        expect(buffers[1].destroy).toHaveBeenCalledOnce();
        expect(buffers[2].destroy).toHaveBeenCalledOnce();
        expect(created).toEqual([buffers[0], buffers[3], buffers[4]]);
    });

    it('uploads one packed building mesh and preserves ranges across missing heights', () => {
        const render = new ComputeRender();
        const upload = vi.spyOn(render as any, 'createBuffer').mockImplementation(() => ({}));
        const mesh = render['triangulateLayer']({ id: 'blocks', type: 'buildings', collection: {
            type: 'FeatureCollection', features: [10, undefined, 15].map((height, i) => ({
                type: 'Feature', autkId: [87, 102, 0][i], properties: { height }, geometry: { type: 'Polygon',
                    coordinates: [[[i, 0], [i + 1, 0], [i + 1, 1], [i, 1], [i, 0]]] },
            })),
        } }, [0, 0], 0);
        const meta = metadataFor(87, 102, 0);
        const encode = vi.spyOn(render as any, 'encodeIds');
        const draws = render['uploadLayerToGpu']({} as GPUDevice, mesh, meta, []);
        expect(upload.mock.calls[0][3]).toBe(mesh.geometries[0].position);
        expect(upload.mock.calls[1][3]).toBe(mesh.geometries[0].indices);
        expect(draws[0].vBuf).toBe(draws[1].vBuf);
        expect(draws[0].iBuf).toBe(draws[1].iBuf);
        expect(draws.map(d => [d.firstIndex, d.indexCount])).toEqual([[0, 30], [30, 30]]);
        expect(encode.mock.calls.map(call => call[1])).toEqual([0, 2]);
    });

    it('preserves building XYZ positions and rebases indices by three coordinates per vertex', () => {
        const render = new ComputeRender();
        const upload = vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
        const geometry: LayerGeometry = { position: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), indices: new Uint32Array([0, 1, 2]), autkId: 87 as AutkId };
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
            geometries: [{ position: new Float32Array([1, 2, 3, 4]), indices: new Uint32Array(0), autkId: 87 as AutkId }],
        };
        const empty = aggregation === 'objects'
            ? render['uploadLayerToGpu']({} as GPUDevice, mesh, featureMeta, [])
            : render['uploadMergedLayerToGpu']({} as GPUDevice, mesh, 0, []);
        expect(empty).toEqual([]);
        expect(upload).not.toHaveBeenCalled();
        mesh.geometries.push({ position: new Float32Array([10, 20, 30, 40, 50, 60]), indices: new Uint32Array([0, 1, 2]), autkId: 87 as AutkId });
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
            geometries: [{ position: new Float32Array(5), indices: new Uint32Array([0, 1, 2]), autkId: 87 as AutkId }],
        };
        expect(() => render['uploadLayerToGpu']({} as GPUDevice, mesh, featureMeta, [])).toThrow(/invalid position data/);
        expect(upload).not.toHaveBeenCalled();
    });
});

describe('render object identity', () => {
    function layer() {
        return {
            id: 'city:a', type: 'polygons' as const,
            collection: { type: 'FeatureCollection' as const, features: [2 ** 40, 0, 41].map(autkId => ({
                type: 'Feature' as const, autkId, properties: {} as Record<string, unknown>,
                geometry: { type: 'Polygon' as const, coordinates: [] },
            })) },
        };
    }

    it('keys objects by layer and session ID across reordering', () => {
        const render = new ComputeRender();
        const a = layer();
        const b = { ...layer(), id: 'b' };
        a.collection.features.reverse();
        expect(render['buildRenderMetadata']([a, b], { type: 'objects' }).objectKeys).toEqual([
            'city%3Aa:41', 'city%3Aa:0', 'city%3Aa:1099511627776', 'b:1099511627776', 'b:0', 'b:41',
        ]);
    });

    it('falls back for null and absent overrides and detects collisions after encoding', () => {
        const render = new ComputeRender();
        const a = { ...layer(), objectIdProperty: 'key' };
        const [first, second] = a.collection.features;
        first.properties.key = 'x:y';
        second.properties.key = null;
        const keys = () => render['buildRenderMetadata']([a], { type: 'objects' }).objectKeys;
        expect(keys()).toEqual(['city%3Aa:x%3Ay', 'city%3Aa:0', 'city%3Aa:41']);
        expect(render['buildRenderMetadata']([a], { type: 'objects' }).objects).toEqual([
            { layerId: 'city:a', autkId: 2 ** 40, objectId: 'x:y' },
            { layerId: 'city:a', autkId: 0, objectId: '0' },
            { layerId: 'city:a', autkId: 41, objectId: '41' },
        ]);
        first.properties.key = '0';
        expect(keys).toThrow(/duplicate/);
        second.properties.key = 0;
        expect(keys).toThrow(/duplicate/);
    });

    it('keeps object slots when the middle feature produces no triangles', () => {
        const render = new ComputeRender();
        const base = layer();
        base.collection.features.reverse();
        const a = { ...base, collection: applyCollectionChanges(base.collection, [
            { op: 'set', id: 41 as import('@urban-toolkit/autk-core').AutkId, path: ['score'], value: 1 },
        ]).collection };
        const metadata = render['buildRenderMetadata']([a], { type: 'objects' });
        expect(metadata.objectKeys).toEqual(['city%3Aa:41', 'city%3Aa:0', 'city%3Aa:1099511627776']);
        const encode = vi.spyOn(render as any, 'encodeIds');
        vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
        const geometries = [41, 2 ** 40, 2 ** 40].map(id => ({
            position: new Float32Array(6), indices: new Uint32Array([0, 1, 2]), autkId: id as AutkId,
        }));
        const mesh = { layer: a, layerIndex: 0, geometries };
        const draws = render['uploadLayerToGpu']({} as GPUDevice, mesh, metadata.featureMetaByLayer[0], []);
        expect(draws.map(draw => draw.indexCount)).toEqual([3, 6]);
        expect(encode.mock.calls.map(call => call[1])).toEqual([0, 2]);
    });

    describe.each(['polygons', 'polylines', 'roads', 'buildings'] as const)('packed %s', type => {
        it.each([undefined, -1, 0.5, 2])('rejects invalid owner %s before uploading any buffers', owner => {
            const render = new ComputeRender();
            const upload = vi.spyOn(render as any, 'createBuffer').mockReturnValue({});
            const mesh = render['triangulateLayer']({
                id: 'packed', type, collection: {
                    type: 'FeatureCollection',
                    features: [0, 10].map(x => ({
                        autkId: 77 + x,
                        type: 'Feature', properties: { height: 12 },
                        geometry: type === 'roads' || type === 'polylines'
                            ? { type: 'LineString', coordinates: [[x, 0], [x + 1, 0]] }
                            : { type: 'Polygon', coordinates: [[[x, 0], [x + 1, 0], [x, 1], [x, 0]]] },
                    })),
                },
            }, [0, 0], 0);
            expect(mesh.components!.map(c => c.autkId)).toEqual([77, 87]);
            Object.assign(mesh.components![1], { autkId: owner });
            const meta = metadataFor(77, 87);
            expect(() => render['uploadLayerToGpu']({} as GPUDevice, mesh, meta, []))
                .toThrow(/invalid mesh autkId in layer "packed", chunk 1/);
            expect(upload).not.toHaveBeenCalled();
        });
    });

    it.each([undefined, -1, 0.5, 1])('rejects invalid chunk index %s before upload', owner => {
        const render = new ComputeRender();
        const geometry = { position: new Float32Array(6), indices: new Uint32Array([0, 1, 2]), autkId: owner as AutkId };
        const mesh = { layer: layer(), layerIndex: 0, geometries: [geometry] };
        expect(() => render['uploadLayerToGpu']({} as GPUDevice, mesh, featureMeta, []))
            .toThrow(/invalid mesh autkId in layer "city:a", chunk 0/);
    });
});
