import type { TestContext } from 'vitest';
import { checkGpuResult } from './gpu-result';

// Vitest owns registration, isolation, timeout and reporting. Retain the scientific
// measurements alongside the assertion result, including those from benchmarks.
export function gpuCase(run: () => Promise<unknown>) {
    return async ({ task }: TestContext) => {
        if (!await navigator.gpu?.requestAdapter()) throw new Error('A WebGPU adapter is required');
        const result = await run();
        checkGpuResult(result);
        Object.assign(task.meta, { result });
        if (task.file.filepath.includes('/benchmarks/')) console.log(JSON.stringify(result, null, 2));
    };
}
