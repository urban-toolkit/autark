import type { Feature, FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { allocateFeatureId, ensureAutkIds, FeatureIndex, reserveAutkIds, validateSuppliedAutkIds } from '../src/feature-identity';

function collection(...features: Array<Feature<null>>): FeatureCollection<null> {
    return { type: 'FeatureCollection', features };
}

const feature = (): Feature<null> => ({ type: 'Feature', geometry: null, properties: {} });

describe('session feature identity', () => {
    it('validates partial updates without enriching missing rows or advancing the allocator', () => {
        const before = allocateFeatureId();
        const missing = Object.freeze(feature());
        const high = { ...feature(), autkId: Number.MAX_SAFE_INTEGER };
        validateSuppliedAutkIds(collection(missing, high));
        expect(missing).not.toHaveProperty('autkId');
        expect(() => validateSuppliedAutkIds(collection(high, { ...high }))).toThrow(/positions/);
        expect(() => validateSuppliedAutkIds(collection(Object.assign(feature(), { autkId: '42' })))).toThrow();
        expect(allocateFeatureId()).toBe(before + 1);
    });

    it('preserves IDs across reordered views and snapshots the loaded order', () => {
        const input = collection(feature(), feature(), feature());
        const source = new FeatureIndex(input);
        const [a, b, c] = source.idsAt([0, 1, 2]);
        const subset = new FeatureIndex(collection(input.features[2], input.features[0]));
        // JS callers may supply strings from URL state, which subtraction would coerce.
        expect(source.indexOf(String(a) as unknown as typeof a)).toBeUndefined();
        input.features.reverse();
        expect(source.positionsOf([c, b, a])).toEqual([2, 1, 0]);
        expect(subset.positionsOf([c, b, a])).toEqual([0, 1]);
        expect(subset.idsAt([1, 9, 0])).toEqual([a, c]);
        expect(new FeatureIndex(collection(feature())).idAt(0)).toBeGreaterThan(c);
    });

    it('validates supplied IDs and missing slots before writing any feature', () => {
        const missing = feature();
        const supplied = Object.assign(feature(), { autkId: 0 });
        expect(() => ensureAutkIds(collection(missing, supplied, { ...supplied }))).toThrow(/positions 1 and 2/);
        expect(missing).not.toHaveProperty('autkId');
        expect(() => ensureAutkIds(collection(missing, Object.freeze(feature())))).toThrow(/position 1/);
        expect(missing).not.toHaveProperty('autkId');
        const index = new FeatureIndex(collection(supplied, missing));
        expect(index.idAt(0)).toBe(0);
        expect(index.idAt(1)).toBeGreaterThan(0);
    });

    it('allocates a contiguous range above all supplied IDs without changing domain fields', () => {
        const high = Math.max(2 ** 40 + 37, allocateFeatureId() + 10);
        const original = Object.freeze({ ...feature(), autkId: high });
        const first = { ...feature(), id: 'parcel-42', properties: { autkId: 'domain value' } };
        const input = collection(first, original, feature(), Object.assign(feature(), { autkId: 0 }));
        const index = new FeatureIndex(input);
        expect(index.idsAt([0, 1, 2, 3])).toEqual([high + 1, high, high + 2, 0]);
        expect(first).toMatchObject({ id: 'parcel-42', properties: { autkId: 'domain value' }, autkId: high + 1 });
        expect(input.features[1]).toBe(original);
        expect({ ...first }).toHaveProperty('autkId', high + 1);
        ensureAutkIds(input);
        expect(new FeatureIndex(input).idsAt([0, 1, 2, 3])).toEqual(index.idsAt([0, 1, 2, 3]));
        expect(allocateFeatureId()).toBe(high + 3);
    });

    it('rejects repeated references before modifying any feature or advancing the allocator', () => {
        const previous = allocateFeatureId();
        const missing = feature();
        const repeated = feature();
        expect(() => ensureAutkIds(collection(missing, repeated, repeated))).toThrow(/reference at positions 1 and 2/);
        expect(missing).not.toHaveProperty('autkId');
        expect(repeated).not.toHaveProperty('autkId');
        expect(allocateFeatureId()).toBe(previous + 1);
    });

    it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '7', null, undefined])(
        'rejects invalid supplied autkId %s atomically',
        autkId => {
            const missing = feature();
            const invalid = Object.assign(feature(), { autkId });
            expect(() => ensureAutkIds(collection(missing, invalid))).toThrow(/Invalid autkId at position 1/);
            expect(missing).not.toHaveProperty('autkId');
            expect(invalid.autkId).toBe(autkId);
        },
    );

    it('rejects hidden or computed IDs without invoking getters', () => {
        const missing = feature();
        for (const descriptor of [{ value: 9 }, { enumerable: true, get() { throw new Error('getter ran'); } }]) {
            const invalid = Object.defineProperty(feature(), 'autkId', descriptor);
            expect(() => ensureAutkIds(collection(missing, invalid))).toThrow(/Invalid autkId at position 1/);
            expect(missing).not.toHaveProperty('autkId');
        }
    });

    it('checks reservation sizes and leaves no gaps on failure', () => {
        const previous = allocateFeatureId();
        for (const size of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
            expect(() => reserveAutkIds(size)).toThrow(RangeError);
        }
        expect(reserveAutkIds(4)).toBe(previous + 1);
        expect(allocateFeatureId()).toBe(previous + 5);
    });

    it('resolves single and batch lookups on reordered subsets, preserving duplicates and skipping misses', () => {
        const input = collection(feature(), feature(), feature());
        const [a, b, c] = new FeatureIndex(input).idsAt([0, 1, 2]);
        const subset = new FeatureIndex(collection(input.features[2], input.features[0]));
        expect(subset.idAt(0)).toBe(c);
        expect(subset.indexOf(a)).toBe(1);
        expect(subset.indexOf(b)).toBeUndefined();
        for (const position of [-1, 0.5, 2, NaN]) expect(subset.idAt(position)).toBeUndefined();
        expect(subset.idsAt([1, 2, 0, 1])).toEqual([a, c, a]);
        expect(subset.positionsOf([a, b, c, a])).toEqual([1, 0, 1]);
        const empty = new FeatureIndex(collection());
        expect(empty.idsAt([0])).toEqual([]);
        expect(empty.positionsOf([a])).toEqual([]);
    });
});
