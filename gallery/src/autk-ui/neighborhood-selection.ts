import type { FeatureCollection } from 'geojson';
import { custom } from '@urban-toolkit/autk-ui';

/** A missing brush differs from an active brush that matches no neighborhoods. */
export const neighborhoodBrush = custom<readonly string[] | null>(
    (raw) => raw === null ? null : Object.freeze([...new Set(raw.split(',').filter(Boolean))]),
    (keys) => keys?.join(',') ?? null,
);

export function neighborhoodSelection(collection: FeatureCollection) {
    const keys = collection.features.map((feature) => String(feature.properties?.nta2020 ?? ''));
    const indexByKey = new Map(keys.map((key, index) => [key, index]));
    return {
        keys(indices: readonly number[]): string[] {
            return indices.flatMap((index) => keys[index] ? [keys[index]] : []);
        },
        indices(saved: readonly string[]): number[] {
            return saved.flatMap((key) => {
                const index = indexByKey.get(key);
                return index === undefined ? [] : [index];
            });
        },
    };
}

/** Replay a saved rectangle at the receiving plot's size. Two values represent an X-only brush. */
export function neighborhoodBrushExtent(box: readonly number[]) {
    const normalized: { x: [number, number]; y?: [number, number] } =
        box.length === 2 ? { x: [box[0], box[1]] } : { x: [box[0], box[2]], y: [box[1], box[3]] };
    return { pixels: {}, normalized };
}
