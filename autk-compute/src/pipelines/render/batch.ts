// WebGPU's default maxDrawCount applies to the entire render pass.
const MAX_DRAWS_PER_PASS = 50_000_000;
const TARGET_TRIANGLES_PER_SUBMISSION = 100_000_000;

/** Each camera sample draws the whole scene into a separate tile of the same pass. */
export function renderBatchSize(maxSamples: number, drawsPerSample: number, trianglesPerSample: number): number {
    if (drawsPerSample === 0) return maxSamples;
    if (drawsPerSample > MAX_DRAWS_PER_PASS) {
        throw new RangeError('ComputeRender: one camera sample exceeds the WebGPU render pass draw limit.');
    }
    const byDraws = Math.floor(MAX_DRAWS_PER_PASS / drawsPerSample);
    // A single sample may exceed the triangle target, but must still fit the pass and device limits.
    const byTriangles = Math.max(1, Math.floor(TARGET_TRIANGLES_PER_SUBMISSION / trianglesPerSample));
    return Math.min(maxSamples, byDraws, byTriangles);
}
