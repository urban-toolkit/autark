import { expect, test } from 'vitest';
import { mapCase } from '../../../fixtures/map-scene';

for (const { name, heights, front } of [
    { name: 'coplanar polygons', heights: [0, 0], front: 1 },
    { name: 'front roof drawn last', heights: [0, 2], front: 1 },
    { name: 'front roof drawn first', heights: [2, 0], front: 0 },
]) {
    test(name + ': hiding the front component reveals the rear', mapCase(async ({ map, layer, pixels }) => {
        map.setView({ center: { longitude: 0, latitude: 0 } });
        const planar = heights[0] === heights[1];
        if (planar) {
            map.loadCollection('overlap', { type: 'polygons', collection: {
                type: 'FeatureCollection',
                features: heights.map(() => ({
                    type: 'Feature' as const, properties: {},
                    geometry: { type: 'Polygon' as const, coordinates: [[[-3, -3], [3, -3], [0, 3], [-3, -3]]] },
                })),
            } });
        } else {
            map.loadMesh('overlap', {
                geometry: heights.map(z => ({
                    position: new Float32Array([-3, -3, z, 3, -3, z, 0, 3, z]), indices: new Uint32Array([0, 1, 2]),
                })),
                components: heights.map((_, featureIndex) => ({ nPoints: 3, nTriangles: 1, featureIndex })),
            });
        }
        async function pick(hidden: number[]) {
            if (planar) map.setSkipped('overlap', (hidden).map(i => map.getFeatureIds('overlap')[i]));
            else map.setSkippedComponents('overlap', hidden);
            const ids = await pixels([], layer('overlap'));
            return ids[(64 * 128 + 64) * 4];
        }
        // The texture stores one-based component IDs. Zero denotes a miss.
        expect(await pick([])).toBe(front + 1);
        expect(await pick([front])).toBe(2 - front);
        expect(await pick([0, 1])).toBe(0);
        expect(await pick([])).toBe(front + 1);
    }));
}
