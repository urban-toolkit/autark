import { afterAll, beforeAll } from 'vitest';
import { getSharedGpuDevice } from '../../src/workspace/runtime/device-manager';

let device: GPUDevice;
const errors: string[] = [];
const capture = (event: GPUUncapturedErrorEvent) => errors.push(event.error.message);
beforeAll(async () => {
    device = await getSharedGpuDevice();
    device.addEventListener('uncapturederror', capture);
});
afterAll(async () => {
    if (!device) return;
    await device.queue.onSubmittedWorkDone();
    device.removeEventListener('uncapturederror', capture);
    if (errors.length) throw new Error('Uncaptured GPU errors: ' + errors.join(', '));
});
