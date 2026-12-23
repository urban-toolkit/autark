import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import type { FeatureCollection, Polygon } from 'geojson';
import { AutkMap } from '../../../../src/map';

/** Run explicitly with the WebGPU test runner. No machine-specific performance assertions. */
async function runWebGpuCases() {
    const collection: FeatureCollection<Polygon> = {
        type: 'FeatureCollection',
        features: Array.from({ length: 160000 }, (_, id) => {
            const x = id % 400 * 20, y = Math.floor(id / 400) * 20;
            return { type: 'Feature', id, properties: { height: 5 + id % 50 },
                geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 10, y], [x + 10, y + 12], [x, y + 12], [x, y]]] } };
        }),
    };
    const samples = [];
    for (let i = 0; i < 9; i++) {
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'width:640px;height:480px';
        document.body.append(canvas);
        const map = new AutkMap(canvas, { showUi: false });
        try {
            await map.init();
            const { device } = map.renderer;
            const queue = device.queue;
            const write = queue.writeBuffer;
            let bytes = 0;
            await queue.onSubmittedWorkDone();
            queue.writeBuffer = function (buffer, offset, data, start, size) {
                const element = 'BYTES_PER_ELEMENT' in data ? Number(data.BYTES_PER_ELEMENT) : 1;
                bytes += size === undefined ? data.byteLength - (start ?? 0) * element : size * element;
                return Reflect.apply(write, queue, [buffer, offset, data, start, size]);
            };
            try {
                const start = performance.now();
                map.loadCollection('buildings', { type: 'buildings', collection });
                const load = performance.now() - start;
                map.fitBounds();
                map.draw();
                await new Promise(requestAnimationFrame);
                await queue.onSubmittedWorkDone();
                if (i >= 2) samples.push({ loadMs: load, frameMs: performance.now() - start, uploadedBytes: bytes });
            } finally {
                queue.writeBuffer = write;
            }
        } finally {
            map.destroy();
            canvas.remove();
        }
    }
    return { syntheticBuildings: collection.features.length, warmups: 2, samples };
}

test('building load', gpuCase(runWebGpuCases), 600_000);
