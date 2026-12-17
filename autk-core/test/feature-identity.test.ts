import type { Feature, FeatureCollection } from 'geojson';
import { describe, expect, it } from 'vitest';
import { ensureAutkIds, FeatureIndex } from '../src/feature-identity';

function collection(...features: Array<Feature<null>>): FeatureCollection<null> {
    return { type: 'FeatureCollection', features };
}

const feature = (): Feature<null> => ({ type: 'Feature', geometry: null, properties: {} });

describe('session feature identity', () => {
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
});
