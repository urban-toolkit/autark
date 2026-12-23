import type { Feature, FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { allocateFeatureId, ensureAutkIds, isAutkId, getFeatureIds, getFeature, getFeatures, indexFeatures, reserveAutkIds, validateSuppliedAutkIds } from '../../../../src/feature-identity';

function collection(...features: Array<Feature<null>>): FeatureCollection<null> {
    return { type: 'FeatureCollection', features };
}

const feature = (): Feature<null> => ({ type: 'Feature', geometry: null, properties: {} });

describe('session feature identity', () => {
    it('checks the full numeric range without claiming membership or reserving IDs', () => {
        const previous = allocateFeatureId();
        for (const id of [0, 2 ** 32 + 17, Number.MAX_SAFE_INTEGER]) expect(isAutkId(id)).toBe(true);
        for (const id of [-1, 0.1, NaN, Infinity, 2 ** 53, '0', null, undefined, true]) expect(isAutkId(id)).toBe(false);
        expect(allocateFeatureId()).toBe(previous + 1);
    });

    it('looks up identified features after copies, filters and reordering without depending on source keys', () => {
        const source = collection(...[72, 0, 2 ** 34].map(autkId => ({ ...feature(), id: 'same', autkId })));
        const [a, b, c] = ensureAutkIds(source).features.map(f => f.autkId);
        const subset = structuredClone(collection(source.features[2], source.features[1]));
        const byId = indexFeatures(subset);
        expect(getFeature(subset, b)).toBe(subset.features[1]);
        expect(getFeature(subset, a)).toBeUndefined();
        expect(getFeatures(subset, [b, a, c, b])).toEqual([subset.features[1], subset.features[0], subset.features[1]]);
        expect(byId.get(c)).toBe(subset.features[0]);
        expect(getFeatures(collection(), [a])).toEqual([]);
        expect(getFeature(subset, '0' as unknown as typeof b)).toBeUndefined();
    });

    it('shares identity only if assigned before independent copies', () => {
        const source = collection(feature(), feature());
        const independent = structuredClone(source);
        const ids = [...indexFeatures(source).keys()];
        expect(getFeatures(structuredClone(source), ids)).toEqual(source.features);
        expect(getFeatures(independent, ids)).toEqual([]);
    });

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
        const snapshot = getFeatureIds(input);
        const [a, b, c] = snapshot;
        const subset = collection(input.features[2], input.features[0]);
        expect(getFeature(input, String(a) as unknown as typeof a)).toBeUndefined();
        input.features.reverse();
        expect(getFeatureIds(input)).toEqual([c, b, a]);
        expect(snapshot).toEqual([a, b, c]);
        expect(getFeatures(subset, [c, b, a])).toEqual(subset.features);
        expect(getFeatureIds(collection(feature()))[0]).toBeGreaterThan(c);
    });

    it('validates supplied IDs and missing slots before writing any feature', () => {
        const missing = feature();
        const supplied = Object.assign(feature(), { autkId: 0 });
        expect(() => ensureAutkIds(collection(missing, supplied, { ...supplied }))).toThrow(/positions 1 and 2/);
        expect(missing).not.toHaveProperty('autkId');
        expect(() => ensureAutkIds(collection(missing, Object.freeze(feature())))).toThrow(/position 1/);
        expect(missing).not.toHaveProperty('autkId');
        const ids = getFeatureIds(collection(supplied, missing));
        expect(ids[0]).toBe(0);
        expect(ids[1]).toBeGreaterThan(0);
    });

    it('allocates a contiguous range above all supplied IDs without changing domain fields', () => {
        const high = Math.max(2 ** 40 + 37, allocateFeatureId() + 10);
        const original = Object.freeze({ ...feature(), autkId: high });
        const first = { ...feature(), id: 'parcel-42', properties: { autkId: 'domain value' } };
        const input = collection(first, original, feature(), Object.assign(feature(), { autkId: 0 }));
        const ids = getFeatureIds(input);
        expect(ids).toEqual([high + 1, high, high + 2, 0]);
        expect(first).toMatchObject({ id: 'parcel-42', properties: { autkId: 'domain value' }, autkId: high + 1 });
        expect(input.features[1]).toBe(original);
        expect({ ...first }).toHaveProperty('autkId', high + 1);
        ensureAutkIds(input);
        expect(getFeatureIds(input)).toEqual(ids);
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
        const [a, b, c] = getFeatureIds(input);
        const subset = collection(input.features[2], input.features[0]);
        expect(getFeature(subset, c)).toBe(input.features[2]);
        expect(getFeature(subset, b)).toBeUndefined();
        for (const invalid of [-1, 0.5, NaN]) expect(getFeature(subset, invalid as typeof a)).toBeUndefined();
        expect(getFeatures(subset, [a, b, c, a])).toEqual([input.features[0], input.features[2], input.features[0]]);
        expect(getFeatureIds(collection())).toEqual([]);
        expect(getFeatures(collection(), [a])).toEqual([]);
    });
});
