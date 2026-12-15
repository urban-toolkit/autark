import { custom } from '@urban-toolkit/autk-ui';

/** Save the positional feature IDs and distinguish an empty brush from a cleared brush. */
export const brushFeatureIds = custom<readonly number[] | null>(
    (raw) => {
        if (raw === null) return null;
        const tokens = raw === '' ? [] : raw.split(',');
        if (tokens.some((token) => !/^\d+$/.test(token))) return null;
        const ids = tokens.map(Number);
        return ids.every(Number.isSafeInteger) ? Object.freeze([...new Set(ids)]) : null;
    },
    (ids) => ids?.join(',') ?? null,
);

/** Replay a saved rectangle at the receiving plot's size. Two values represent an X-only brush. */
export function savedBrushExtent(box: readonly number[]) {
    const normalized: { x: [number, number]; y?: [number, number] } =
        box.length === 2 ? { x: [box[0], box[1]] } : { x: [box[0], box[2]], y: [box[1], box[3]] };
    return { pixels: {}, normalized };
}
