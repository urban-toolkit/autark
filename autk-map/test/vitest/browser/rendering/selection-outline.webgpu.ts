import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { crsToLonLat } from '@urban-toolkit/autk-core';
import { AutkMap } from '../../../../src/map';

/** Verify that committed selection borders remain visible after camera navigation. */
async function runWebGpuCases() {
    const host = document.createElement('div');
    host.style.cssText = 'position:relative;width:128px;height:128px';
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:128px;height:128px';
    host.append(canvas);
    document.body.append(host);
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false, selectionColor: '#126a82' });
    let readback: GPUBuffer | undefined;
    try {
        await map.init();
        map.renderer.resize(128, 128, 1);
        map.camera.resize(128, 128);
        map.loadCollection('extent', { collection: { type: 'FeatureCollection', features: [{
            type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [
                [[-1000, -1000], [1000, -1000], [1000, 1000], [-1000, 1000], [-1000, -1000]],
            ] },
        }] }, type: 'polygons' });
        map.updateRenderInfo('extent', { opacity: 0 });
        const selection = map.createNamedSelection();
        selection.addPlace({ kind: 'region', ring: [[-400, -300], [400, -300], [400, 300], [-400, 300], [-400, -300]]
            .map(([x, y]) => crsToLonLat('EPSG:3857', x, y)) });
        map.fitBounds([-1000, -1000, 1000, 1000]);
        readback = map.renderer.device.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const pixels = async () => {
            const finish = map.renderer.finish.bind(map.renderer);
            map.renderer.finish = () => {
                map.renderer.commandEncoder.copyTextureToBuffer({ texture: canvas.getContext('webgpu')!.getCurrentTexture() },
                    { buffer: readback!, bytesPerRow: 512 }, [128, 128]);
                finish();
            };
            try {
                (map as unknown as { _flatRenderPath: { renderFrame(): void } })._flatRenderPath.renderFrame();
            } finally { map.renderer.finish = finish; }
            await readback!.mapAsync(GPUMapMode.READ);
            const bytes = new Uint8Array(readback!.getMappedRange()).slice();
            readback!.unmap();
            let border = 0;
            // BGRA output: only the opaque blue/teal border, not its translucent fill.
            for (let i = 0; i < bytes.length; i += 4) {
                if (bytes[i + 2] < 80 && bytes[i] > 90 && bytes[i] > bytes[i + 2] + 40) border++;
            }
            return border;
        };
        const before = await pixels();
        map.camera.translate(0.05, 0);
        map.camera.update();
        const after = await pixels();
        if (before < 50 || after < before * 0.7) throw new Error(`Selection outline disappeared after pan: ${before} → ${after} border pixels.`);
        return { status: 'passed', before, after, checks: ['committed blue border remains visible after pan'] };
    } finally {
        readback?.destroy();
        map.destroy();
        host.remove();
    }
}

test('selection outline', gpuCase(runWebGpuCases));
