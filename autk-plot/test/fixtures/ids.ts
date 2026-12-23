import type { AutkId } from '@urban-toolkit/autk-core';

/** Explicit IDs for deterministic fixtures. */
export function fixtureId(value: number): AutkId {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid fixture ID');
    return value as AutkId;
}
