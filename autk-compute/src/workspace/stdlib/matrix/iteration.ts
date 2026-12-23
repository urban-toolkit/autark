import type { GpuWorkspace, GpuMatrix } from '../../workspace';

export interface IterationOptions {
    /** Other matrices read by the update. */
    inputs?: readonly GpuMatrix[];
    maxIterations: number;
    /** Stop at the first step whose maximum row displacement is within tolerance. */
    tolerance: number;
    /** Number of updates between host checks. The first converged state is retained. */
    checkEvery?: number;
    /** A pure update returning a new matrix of the same shape. */
    step(gpu: GpuWorkspace, current: GpuMatrix): Promise<GpuMatrix>;
}

// The distance is f32. Round the comparison threshold down, so rounding it
// up never accepts a distance rejected by the host's sqrt(d) <= tolerance.
function threshold(tolerance: number) {
    const f = new Float32Array([tolerance * tolerance]);
    if (Math.sqrt(f[0]) > tolerance) new Uint32Array(f.buffer)[0]--;
    return f[0];
}

export async function iterate(parent: GpuWorkspace, initial: GpuMatrix, options: IterationOptions) {
    const { maxIterations, tolerance, checkEvery = 4, inputs = [], step } = options;
    if (
        initial.kind !== 'f32' ||
        !Number.isSafeInteger(maxIterations) ||
        maxIterations < 1 ||
        !Number.isSafeInteger(checkEvery) ||
        checkEvery < 1 ||
        checkEvery > 0xffffffff ||
        !Number.isFinite(tolerance) ||
        tolerance < 0
    )
        throw new RangeError('Invalid iteration options.');
    let iterations = 0,
        converged = false;
    const value = await parent.sequence([initial, ...inputs], async (gpu) => {
        const bound = await gpu.upload(new Float32Array([threshold(tolerance)]));
        let current = initial;
        // Zero while active. After convergence, count the redundant steps so
        // a single scalar recovers the exact stopping iteration.
        let stopped = await gpu.zeros(1, 1, 'u32');
        while (iterations < maxIterations) {
            const next = await gpu.sequence([current, ...inputs], (inner) => step(inner, current));
            const { rows, cols } = initial;
            if (
                next.kind !== 'f32' ||
                next.rows !== rows ||
                next.cols !== cols ||
                next === current ||
                inputs.includes(next)
            )
                throw new Error('Iteration must return a new matrix of the initial shape.');
            const updated = await gpu.map({
                inputs: [next, current, stopped],
                rows,
                cols,
                body: 'return select(x0[i],x1[i],x2[0]!=0u);',
            });
            gpu.release(next);
            const movement = await gpu.squaredDistances(updated, current);
            const maximum = await gpu.reduce(movement, 'max');
            const flag = await gpu.map({
                inputs: [stopped, maximum, bound],
                rows: 1,
                cols: 1,
                kind: 'u32',
                body: 'return select(0u,x0[0]+1u,x0[0]!=0u || x1[0]<=x2[0]);',
            });
            for (const m of [stopped, maximum, movement]) gpu.release(m);
            if (current !== initial) gpu.release(current);
            current = updated;
            stopped = flag;
            iterations++;
            if (iterations % checkEvery === 0 || iterations === maxIterations) {
                const extra = (await gpu.read(stopped))[0];
                if (extra) {
                    converged = true;
                    iterations -= extra - 1;
                    break;
                }
            }
        }
        return current;
    });
    return { value, iterations, converged };
}
