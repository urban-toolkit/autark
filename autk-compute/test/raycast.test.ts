import { describe, expect, it } from 'vitest';
import { ComputeRaycast } from '../src/index';
import { buildTriangleBvh } from '../src/raycast/bvh';
import { packTriangles } from '../src/raycast/triangles';

it('rejects malformed meshes before GPU allocation', async () => {
    const prepare = (mesh: Parameters<typeof packTriangles>[0][number]) => new ComputeRaycast().prepare({ mesh });
    await expect(prepare({ positions: new Float32Array(8) })).rejects.toThrow(/triangle/);
    await expect(prepare({ positions: new Float32Array(9), indices: new Uint32Array([0, 1, 3]) })).rejects.toThrow(/geometry/);
    await expect(prepare({ positions: new Float32Array(9), ownerIndices: new Uint32Array(2) })).rejects.toThrow(/identities/);
});

it('packs indexed and unindexed meshes with exact feature and part IDs in both layouts', () => {
    const meshes = [
        {
            positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]),
            indices: new Uint32Array([0, 1, 2, 2, 3, 0]),
            ownerIndices: new Uint32Array([11, 0xfffffffe]),
            partIndices: new Uint32Array([1, 0x1000001]),
        },
        { positions: new Float32Array([2, 0, 0, 3, 0, 0, 2, 1, 0]) },
    ];
    for (const index of ['triangle', 'layer'] as const) {
        const { count, triangles, words } = packTriangles(meshes, index);
        expect(count).toBe(3);
        expect(triangles.slice(12, 15)).toEqual(new Float32Array([1, 1, 0]));
        expect([words[15], words[23]]).toEqual([0xfffffffe, 0x1000001]);
        expect([words[7], words[19], words[31]]).toEqual(index === 'layer' ? [0, 0, 1] : [0, 1, 2]);
    }
});

it('checks the consumer’s triangle limit before allocating storage', () => {
    const meshes = [{ positions: new Float32Array(18) }];
    expect(() => packTriangles(meshes, 'triangle', 2)).toThrow(/size range/);
    expect(packTriangles(meshes, 'triangle', 3).count).toBe(2);
});

describe('triangle BVH', () => {
    it('covers every triangle once even for coincident centroids', () => {
        const positions = Float32Array.from(Array(257).fill([0, 0, 1, 1, 0, 1, 0, 1, 1]).flat());
        const packed = packTriangles([{ positions }]);
        const nodes = buildTriangleBvh(packed);
        const seen: number[] = [];
        for (let i = 0; i < nodes.length; i += 8) {
            const leaf = nodes[i + 7];
            const first = leaf & 0xfffffff;
            for (let j = 0; j < leaf >>> 28; j++) seen.push(packed.words[(first + j) * 12 + 7]);
            expect(nodes[i + 3]).toBeGreaterThan(i / 8);
            expect(nodes[i + 3]).toBeLessThanOrEqual(nodes.length / 8);
        }
        expect(seen.sort((a, b) => a - b)).toEqual(Array.from({ length: 257 }, (_, i) => i));
    });

    it('partitions a packed copy and keeps each source triangle ID attached to its vertices', () => {
        const xs = [20, 1, 18, 3, 16, 5, 14, 7, 12, 9];
        const positions = Float32Array.from(xs.flatMap((x) => [x, 0, 0, x + 1, 0, 0, x, 1, 0]));
        const packed = packTriangles([{ positions }]);
        const nodes = buildTriangleBvh(packed);
        const { triangles, words } = packed;
        const bounds = new Float32Array(nodes.buffer);
        expect([bounds[0], bounds[4], nodes[3]]).toEqual([1, 21, 3]);
        expect([bounds[8], bounds[12], bounds[16], bounds[20]]).toEqual([1, 10, 12, 21]);
        expect(positions[0]).toBe(20);
        for (let i = 0; i < words.length; i += 12) {
            expect(triangles[i]).toBe(xs[words[i + 7]]);
        }
    });
});
