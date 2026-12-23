/// <reference types="@webgpu/types" />

/**
 * @module DeviceManager
 * Shared GPU device acquisition for compute workloads.
 *
 * This module caches a single GPU device promise so concurrent callers share
 * the same adapter and device request.
 */
const lostDevices = new WeakSet<GPUDevice>();

/** Long-lived scenes and workspaces must be recreated after their device is lost. */
export function checkDevice(device: GPUDevice): void {
    if (lostDevices.has(device)) throw new Error('WebGPU device lost. Prepare the workload again.');
}

let sharedDevicePromise: Promise<GPUDevice> | null = null;

/**
 * Returns the shared GPU device, initializing it on first use with retry.
 *
 * @returns Promise resolving to the shared `GPUDevice` instance.
 * @throws If WebGPU is not supported in the current browser.
 * @throws If no GPU adapter can be obtained after retry.
 * @example
 * const device = await getSharedGpuDevice();
 */
export async function getSharedGpuDevice(): Promise<GPUDevice> {
    if (!sharedDevicePromise) {
        // Cache the pending request before even a synchronous adapter failure can clear it.
        const devicePromise = Promise.resolve().then(async () => {
            try {
                if (!globalThis.navigator?.gpu) {
                    throw new Error('WebGPU not supported.');
                }

                let adapter = await navigator.gpu.requestAdapter();
                if (!adapter) {
                    // Chrome sometimes returns null briefly after a device loss.
                    await new Promise<void>((resolve) => globalThis.setTimeout(resolve, 150));
                    adapter = await navigator.gpu.requestAdapter();
                }
                if (!adapter) {
                    throw new Error('Failed to get GPU adapter.');
                }

                const device = await adapter.requestDevice({
                    // Request buffer and storage binding limits for large compute workloads
                    requiredLimits: {
                        maxBufferSize: adapter.limits.maxBufferSize,
                        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
                        maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage,
                    },
                });

                // Handle device loss by clearing the cache
                device.lost.then((info) => {
                    lostDevices.add(device);
                    console.error(`WebGPU device lost: ${info.message}`);
                    if (sharedDevicePromise === devicePromise) {
                        sharedDevicePromise = null;
                    }
                });

                return device;
            } catch (error) {
                if (sharedDevicePromise === devicePromise) {
                    sharedDevicePromise = null;
                }
                throw error;
            }
        });
        sharedDevicePromise = devicePromise;
    }
    return sharedDevicePromise;
}
