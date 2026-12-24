const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
export const noop = () => {};

export async function measure(update: (i: number) => void, check: (i: number) => boolean) {
    const samples = [];
    for (let i = 0; i < 110; i++) {
        await frame();
        const start = performance.now();
        update(i);
        await frame();
        const elapsed = performance.now() - start;
        if (!check(i)) throw new Error('Incorrect highlight at trial ' + i);
        if (i >= 10) samples.push(elapsed);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    return { p50: sorted[49], p95: sorted[94], samples };
}
