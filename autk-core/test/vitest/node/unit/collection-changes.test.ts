import type { FeatureCollection, Point } from 'geojson';
import { describe, expect, it } from 'vitest';
import { applyCollectionChanges, type PropertyEdit } from '../../../../src/collection-changes';
import { allocateFeatureId, type AutkId } from '../../../../src/feature-identity';

const zero = 0 as AutkId;
const high = Number.MAX_SAFE_INTEGER as AutkId;
const score = ['compute', 'score'] as const;
const set: PropertyEdit = { op: 'set', id: zero, path: score, value: 0.8 };

function fixture() {
    const other = Object.freeze({ sun: 3 });
    const compute = Object.freeze({ score: 0.4, other });
    const properties = Object.freeze({ compute, 'compute.score': 99, height: 20, draft: true });
    const features = [high, zero, 23 as AutkId].map((autkId, i) => Object.freeze({
        type: 'Feature' as const, autkId, id: 'lot-' + i, properties,
        geometry: { type: 'Point' as const, coordinates: [i, 0] },
    }));
    const base: FeatureCollection<Point> & { __autk_layer: string } = {
        type: 'FeatureCollection', features, __autk_layer: 'points', bbox: [0, 0, 2, 0],
    };
    Object.freeze(features);
    return Object.freeze(base);
}

describe('applyCollectionChanges', () => {
    it('copies only changed paths and retains identities, metadata, order and unrelated values', () => {
        const base = fixture();
        const before = allocateFeatureId();
        const { collection, summary } = applyCollectionChanges(base, [
            set,
            { op: 'unset', id: zero, path: ['draft'] },
            { op: 'set', id: zero, path: ['compute', 'unit'], value: 'ratio' },
            { ...set, id: high },
            { op: 'set', id: high, path: ['compute.score'], value: null },
            { op: 'set', id: high, path: ['autkId'], value: 'ordinary property' },
            { op: 'set', id: high, path: ['height'], value: 21 },
        ]);
        expect(allocateFeatureId()).toBe(before + 1);
        expect(collection).not.toBe(base);
        expect(collection).toMatchObject({ __autk_layer: 'points', bbox: base.bbox });
        expect(collection.features.map(f => f.id)).toEqual(['lot-0', 'lot-1', 'lot-2']);
        const [a, b, c] = collection.features;
        expect(a).toMatchObject({ autkId: high, properties: {
            'compute.score': null, compute: { score: 0.8 }, autkId: 'ordinary property', height: 21,
        } });
        expect(b).toMatchObject({ autkId: zero, properties: {
            'compute.score': 99, compute: { score: 0.8, unit: 'ratio' }, height: 20,
        } });
        expect(b.properties).not.toHaveProperty('draft');
        expect(b.geometry).toBe(base.features[1].geometry);
        expect(b.properties!.compute.other).toBe(base.features[1].properties!.compute.other);
        expect(c).toBe(base.features[2]);
        expect(c.properties!.compute.score).toBe(0.4);
        expect(summary).toEqual({
            affectedIds: [zero, high],
            changedProperties: [score, ['draft'], ['compute', 'unit'], ['compute.score'], ['autkId'], ['height']],
            geometryChanged: false, membershipChanged: false,
        });
    });

    it('creates missing object parents only for sets and distinguishes null from removal', () => {
        const base = { type: 'FeatureCollection' as const, features: [
            { type: 'Feature' as const, autkId: zero, geometry: null, properties: null },
        ] };
        const remove = { op: 'unset', id: zero, path: score } as const;
        expect(applyCollectionChanges(base, [remove]).collection).toBe(base);
        const first = applyCollectionChanges(base, [{ ...set, value: null }]);
        expect(first.collection.features[0].properties).toEqual({ compute: { score: null } });
        const next = applyCollectionChanges(first.collection, [remove]);
        expect(next.collection.features[0].properties).toEqual({ compute: {} });
        expect(base.features[0].properties).toBeNull();
    });

    it('snapshots JSON values and paths, compares objects by key and arrays by order', () => {
        const value = [{ x: 1, y: 2 }, null, false];
        const path: [string] = ['items'];
        const first = applyCollectionChanges(fixture(), [{ ...set, path, value }]);
        path[0] = 'other';
        value[0] = null;
        expect(first.summary.changedProperties).toEqual([['items']]);
        const same = applyCollectionChanges(first.collection, [
            { ...set, path: ['items'], value: [{ y: 2, x: 1 }, null, false] },
            { op: 'unset', id: high, path: ['absent'] },
        ]);
        expect(same.collection).toBe(first.collection);
        expect(same.summary).toEqual({ affectedIds: [], changedProperties: [], geometryChanged: false, membershipChanged: false });
        expect(applyCollectionChanges(first.collection, []).collection).toBe(first.collection);
        const second = applyCollectionChanges(first.collection, [{ ...set, path: ['items'], value: [false, null, { x: 1, y: 2 }] }]);
        expect(second.summary.affectedIds).toEqual([zero]);
        expect(() => applyCollectionChanges(first.collection, [{ ...set, path: ['items', '0'] }])).toThrow();
    });

    it('distinguishes a missing parent from a null or scalar parent', () => {
        const base = fixture();
        const nested = { ...set, path: ['analysis', 'score'] } as const;
        const { collection } = applyCollectionChanges(base, [nested]);
        expect(collection.features[1].properties!.analysis).toEqual({ score: 0.8 });
        const cleared = applyCollectionChanges(base, [{ ...set, path: ['analysis'], value: null }]);
        expect(() => applyCollectionChanges(cleared.collection, [nested])).toThrow(/non-object/);
        expect(cleared.collection.features[1].properties!.analysis).toBeNull();
    });

    it('rejects missing, invalid, duplicate and inherited IDs without assigning replacements', () => {
        const row = { type: 'Feature' as const, geometry: null, properties: {} };
        for (const bad of [row, { ...row, autkId: -1 }, { ...row, autkId: zero }, Object.assign(Object.create({ autkId: high }), row)]) {
            expect(() => applyCollectionChanges({ type: 'FeatureCollection', features: [{ ...row, autkId: zero }, bad] }, [set])).toThrow();
        }
        expect(row).not.toHaveProperty('autkId');
        expect(() => applyCollectionChanges({ ...fixture(), __autk_layer: 'raster' } as FeatureCollection, [set])).toThrow(/vector/);
    });

    it('rejects conflicts in either order including no-op parent and child edits', () => {
        const parent = { op: 'unset', id: zero, path: ['compute'] } as const;
        for (const edits of [[set, parent], [parent, set], [set, set], [parent, parent]]) {
            expect(() => applyCollectionChanges(fixture(), edits)).toThrow(/overlapping/i);
        }
        expect(() => applyCollectionChanges(fixture(), [
            { ...parent, path: ['missing'] }, { ...parent, path: ['missing', 'child'] },
        ])).toThrow();
    });

    it('rejects malformed or unsafe edits and leaves the source unchanged after a bad final edit', () => {
        const base = structuredClone(fixture());
        const cyclic: Record<string, unknown> = {};
        cyclic.self = cyclic;
        const badValues = [undefined, NaN, Infinity, 1n, new Date(), cyclic, [1, undefined], Array(2),
            { deep: { bad: NaN } }, { get bad() { throw new Error('getter called'); } }];
        const invalid = [
            { ...set, id: 3 }, { ...set, id: '0' }, { ...set, op: 'insert' }, { ...set, extra: true },
            { ...set, op: 'unset' }, { ...set, path: [] }, { ...set, path: [''] }, { ...set, path: [0] },
            { ...set, path: ['height', 'child'] }, { ...set, path: ['__proto__', 'polluted'] },
            { ...set, path: ['constructor', 'prototype', 'polluted'] }, { ...set, path: ['compute', 'prototype'] },
            ...badValues.map(value => ({ ...set, value })),
        ];
        for (const bad of invalid) {
            expect(() => applyCollectionChanges(base, [{ ...set, id: high }, bad as PropertyEdit])).toThrow(TypeError);
            expect(base).toEqual(fixture());
        }
        expect({}).not.toHaveProperty('polluted');
    });
});
