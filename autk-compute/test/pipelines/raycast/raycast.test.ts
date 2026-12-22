import { describe, expect, it } from 'vitest';
import { prepareRayScene } from '../../../src/pipelines/raycast/scene';
import { ComputeGpgpu } from '../../../src';

describe('ray scene preparation', () => {
    it('preserves original feature, part and triangle identity through spatial sorting', () => {
        const square = (x: number) => ({
            type: 'Polygon' as const,
            coordinates: [
                [
                    [x, 0],
                    [x + 1, 0],
                    [x + 1, 1],
                    [x, 1],
                    [x, 0],
                ],
            ],
        });
        const tree = prepareRayScene({
            layers: [
                {
                    id: 'houses',
                    type: 'buildings',
                    collection: {
                        type: 'FeatureCollection',
                        features: [
                            {
                                type: 'Feature',
                                autkId: 48,
                                geometry: { type: 'GeometryCollection', geometries: [square(12), square(0)] },
                                properties: {
                                    parts: [
                                        { geometryIndex: 0, height: 2 },
                                        { geometryIndex: 1, height: 3 },
                                    ],
                                },
                            },
                        ],
                    },
                },
            ],
        });
        const ids = new Set<number>();
        for (let i = 0; i < tree.words.length; i += 12) {
            expect(tree.features[tree.words[i + 3]].autkId).toBe(48);
            expect(tree.words[i + 11]).toBe(tree.triangles[i] < 5 ? 1 : 0);
            ids.add(tree.words[i + 7]);
        }
        expect(ids.size).toBe(tree.words.length / 12);
    });
    it('rejects malformed inputs before GPU allocation', async () => {
        expect(() => prepareRayScene({ mesh: { positions: new Float32Array(8) } })).toThrow(/triangle/);
        expect(() =>
            prepareRayScene({ mesh: { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 3]) } }),
        ).toThrow(/geometry/);
        await expect(new ComputeGpgpu().reduceRuns([new Uint8Array(3)], [1])).rejects.toThrow(/sequence/);
    });
});

it('converts building meters to scene units before applying model exaggeration', () => {
    const source = prepareRayScene({
        layers: [{
            id: 'buildings', type: 'buildings', buildingHeightScale: 2,
            crs: '+proj=utm +zone=18 +datum=WGS84 +units=us-ft +no_defs',
            collection: { type: 'FeatureCollection', features: [{
                type: 'Feature', autkId: 1, properties: { height: 30 },
                geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [0, 10], [0, 0]]] },
            }] },
        }],
    });
    expect(Math.max(...source.triangles.filter((_, i) => i % 4 === 2))).toBeCloseTo(60 * 3937 / 1200);
});
