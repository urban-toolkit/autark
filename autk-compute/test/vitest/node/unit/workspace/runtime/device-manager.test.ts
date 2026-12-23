import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.resetModules();
});

const limits = { maxBufferSize: 1024 * 1024, maxStorageBufferBindingSize: 65536, maxStorageBuffersPerShaderStage: 10 };

async function runtime() {
    let lose!: (reason: { message: string }) => void;
    const device = { lost: new Promise<{ message: string }>(resolve => { lose = resolve; }) };
    const requestDevice = vi.fn().mockResolvedValue(device);
    const requestAdapter = vi.fn().mockResolvedValue({ limits, requestDevice });
    vi.stubGlobal('navigator', { gpu: { requestAdapter } });
    const manager = await import('../../../../../../src/workspace/runtime/device-manager');
    return { ...manager, requestAdapter, requestDevice, device, lose };
}

it('shares a single request and its storage limits across concurrent and later calls', async () => {
    const { getSharedGpuDevice, requestAdapter, requestDevice, device } = await runtime();
    const [a, b] = await Promise.all([getSharedGpuDevice(), getSharedGpuDevice()]);
    expect(a).toBe(device);
    expect(b).toBe(device);
    expect(await getSharedGpuDevice()).toBe(device);
    expect(requestAdapter).toHaveBeenCalledOnce();
    expect(requestDevice).toHaveBeenCalledExactlyOnceWith({ requiredLimits: limits });
});

it('recovers when WebGPU becomes available after an unsupported environment', async () => {
    const { getSharedGpuDevice, device } = await runtime();
    const available = navigator;
    vi.stubGlobal('navigator', {});
    await expect(getSharedGpuDevice()).rejects.toThrow(/WebGPU not supported/);
    vi.stubGlobal('navigator', available);
    expect(await getSharedGpuDevice()).toBe(device);
});

it('retries adapter acquisition once, then lets the next call start over', async () => {
    vi.useFakeTimers();
    const { getSharedGpuDevice, requestAdapter, device } = await runtime();
    requestAdapter.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    const failure = expect(getSharedGpuDevice()).rejects.toThrow(/Failed to get GPU adapter/);
    await vi.runAllTimersAsync();
    await failure;
    expect(requestAdapter).toHaveBeenCalledTimes(2);
    expect(await getSharedGpuDevice()).toBe(device);
});

it('invalidates the lost device and supplies a fresh one for new work', async () => {
    const { getSharedGpuDevice, requestDevice, checkDevice, lose } = await runtime();
    const first = await getSharedGpuDevice();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lose({ message: 'test loss' });
    await first.lost;
    expect(() => checkDevice(first)).toThrow(/device lost/);
    const replacement = { lost: new Promise(() => {}) };
    requestDevice.mockResolvedValueOnce(replacement);
    const next = await getSharedGpuDevice();
    expect(next).toBe(replacement);
    expect(() => checkDevice(next)).not.toThrow();
});
