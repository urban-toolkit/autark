import { describe, it, expect } from 'vitest';
import type { FeatureCollection, Geometry } from 'geojson';
import { prepareFields, validateFields, readFields } from '../../../../../../../src/workspace/stdlib/data/feature-fields';
import { packGeometry, unpackGeometry } from '../../../../../../../src/workspace/stdlib/data/geometry-encoding';
import { registeredAlgorithm, registerAlgorithm, unregisterAlgorithm, type GpuWorkspace } from '../../../../../../../src';

function rows(...values: unknown[]): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        features: values.map((v) => ({ type: 'Feature', properties: { v }, geometry: null })),
    };
}

describe('structured feature fields', () => {
    it('validates and snapshots shapes on registration', () => {
        const name = 'immutable-fields';
        const shape = [1, 2, 3];
        const definition = {
            name,
            inputs: { a: { type: 'tensor' as const, shape } },
            async execute() {
                return {};
            },
        };
        registerAlgorithm(definition);
        try {
            shape[0] = 0;
            expect(registeredAlgorithm(name)!.inputs).toEqual({ a: { type: 'tensor', shape: [1, 2, 3] } });
        } finally {
            unregisterAlgorithm(name);
        }
        expect(() => registerAlgorithm(definition)).toThrow(/dimensions/);
        expect(() => registerAlgorithm({ ...definition, inputs: {}, targetWidth: 2 })).toThrow(/distinct/);
        expect(() => registerAlgorithm({ ...definition, inputs: ['v'], targetWidth: 0 })).toThrow(/target width/);
    });
    it('rejects mismatched shapes and invalid samples before acquiring a device', () => {
        const patch = { v: { type: 'image', height: 1, width: 2, channels: 2 } } as const;
        expect(() => prepareFields(rows([[[1, 2], [3]]]), patch)).toThrow(/shape/);
        expect(() => prepareFields(rows(1), patch, { wrong: 'v' })).toThrow(/named/);
        expect(() =>
            prepareFields(
                rows([
                    [
                        [1, 2],
                        [3, 1e50],
                    ],
                ]),
                patch,
            ),
        ).toThrow(/finite/);
        const { packed } = prepareFields(rows(new Uint8Array([1, 2, 3, 4])), patch);
        expect(packed.v).toMatchObject({ width: 4, data: new Float32Array([1, 2, 3, 4]) });
        expect(() =>
            prepareFields(
                rows([
                    [1e9, 1],
                    [1e9 + 1, 2],
                ]),
                { v: { type: 'timeseries', irregular: true } },
            ),
        ).toThrow(/increasing/);
    });
    it('checks row alignment, offset bounds and irregular output timestamps', async () => {
        const data = { rows: 2, cols: 2, kind: 'f32' } as const;
        const offsets = { rows: 3, cols: 1, kind: 'u32' } as const;
        const fields = { v: { type: 'timeseries', irregular: true, data, offsets } } as const;
        expect(() => validateFields(fields, undefined, 3)).toThrow(/Incompatible/);
        expect(() => validateFields(fields, { v: { type: 'timeseries', channels: 2 } })).toThrow(/Incompatible/);
        const index = new Uint32Array([0, 3, 2]);
        const gpu = {
            async read(m: unknown) {
                return m === offsets ? index : Float32Array.from([1, 0, 0, 1]);
            },
        } as GpuWorkspace;
        await expect(readFields(gpu, fields)).rejects.toThrow(/offsets/);
        index[1] = 0;
        await expect(readFields(gpu, fields)).rejects.toThrow(/increasing/);
    });
    it('round-trips nested GeoJSON and rejects malformed shader output', () => {
        const ring = [
            [0, 0],
            [0, 1],
            [1, 0],
            [0, 0],
        ];
        const shapes: (Geometry | null)[] = [
            null,
            {
                type: 'GeometryCollection',
                geometries: [
                    { type: 'Point', coordinates: [] },
                    { type: 'Point', coordinates: [1, 2, 3] },
                    {
                        type: 'MultiPoint',
                        coordinates: [
                            [1, 2],
                            [2, 3, 4],
                        ],
                    },
                    { type: 'LineString', coordinates: ring },
                    { type: 'MultiLineString', coordinates: [ring, ring] },
                    { type: 'Polygon', coordinates: [ring, ring] },
                    { type: 'MultiPolygon', coordinates: [[ring], [ring, ring]] },
                    { type: 'GeometryCollection', geometries: [] },
                ],
            },
        ];
        const { topology, points } = packGeometry(
            shapes.map((geometry) => ({ type: 'Feature', geometry, properties: {} })),
        );
        expect(unpackGeometry(topology, points, 2)).toEqual(shapes);
        points[3] = 1;
        expect(() => unpackGeometry(topology, points, 2)).toThrow(/geometry/);
        points[3] = 3;
        topology[6] = 0;
        expect(() => unpackGeometry(topology, points, 2)).toThrow(/geometry/);
        const empty = packGeometry(rows(1, 2).features);
        expect(unpackGeometry(empty.topology, empty.points, 2)).toEqual([null, null]);
    });
});
