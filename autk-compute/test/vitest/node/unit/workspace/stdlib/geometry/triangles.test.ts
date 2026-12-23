import { expect, it } from 'vitest';
import { packTriangles } from '../../../../../../../src/workspace/stdlib/geometry/triangles';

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
