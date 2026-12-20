import { describe, expect, it } from 'vitest';
import { buildBvh } from '../src/raycast/bvh';
import { ComputeGpgpu } from '../src';

describe('ray scene preparation', () => {
    it('covers every triangle once even for coincident centroids', () => {
        const positions = Float32Array.from(Array(257).fill([0, 0, 1, 1, 0, 1, 0, 1, 1]).flat());
        const tree = buildBvh({ mesh: { positions } });
        const seen: number[] = [];
        for (let i = 0; i < tree.nodes.length; i += 8) {
            const leaf = tree.nodes[i + 7];
            const first = leaf & 0xfffffff;
            for (let j = 0; j < leaf >>> 28; j++) seen.push(tree.words[(first + j) * 12 + 7]);
            expect(tree.nodes[i + 3]).toBeGreaterThan(i / 8);
            expect(tree.nodes[i + 3]).toBeLessThanOrEqual(tree.nodes.length / 8);
        }
        expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 257 }, (_, i) => i));
    });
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
        const tree = buildBvh({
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
        expect(() => buildBvh({ mesh: { positions: new Float32Array(8) } })).toThrow(/triangle/);
        expect(() =>
            buildBvh({ mesh: { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 3]) } }),
        ).toThrow(/geometry/);
        await expect(new ComputeGpgpu().reduceRuns([new Uint8Array(3)], [1])).rejects.toThrow(/sequence/);
    });
});
