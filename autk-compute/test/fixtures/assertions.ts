import { expect } from 'vitest';

/** Capture validation errors whether they occur before dispatch or during GPU work. */
export async function rejects(action: () => unknown, pattern: RegExp) {
    await expect(Promise.resolve().then(action)).rejects.toThrow(pattern);
}

/** Report the largest absolute error and reject missing or nonfinite output. */
export function maxError(actual: ArrayLike<number>, expected: readonly number[], tolerance = 1e-5) {
    expect(actual.length).toBe(expected.length);
    let max = 0;
    for (let i = 0; i < expected.length; i++) {
        const delta = Math.abs(actual[i] - expected[i]);
        if (!(delta <= tolerance)) throw new Error(
            `Index ${i}: expected ${expected[i]} ± ${tolerance}, received ${actual[i]}`,
        );
        max = Math.max(max, delta);
    }
    return max;
}
