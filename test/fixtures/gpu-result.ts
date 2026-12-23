export function checkGpuResult(value: unknown) {
    // A module can return named checks or a single set of measurements.
    if (!value || typeof value !== 'object') throw new Error('Missing WebGPU result');
    const { status, errors, passed, failed, checks } = value as Record<string, unknown>;
    if (!Object.keys(value).length ||
        ('status' in value && status !== 'passed') || (typeof errors === 'number' && errors !== 0) ||
        ('passed' in value && !passed) || failed ||
        [passed, checks].some(list => Array.isArray(list) && !list.length)) {
        throw new Error(`Failed or empty WebGPU result: ${JSON.stringify(value)}`);
    }
}
