import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { ColorMapDomainStrategy, crsToLonLat } from '@urban-toolkit/autk-core';
import { AutkMap } from '../../../../src/map';
import { createCogTileSource } from '../../../../src/cog-tile-source';
import type { TileLayer } from '../../../../src/layer-tiles';
import type { RasterColorStyle } from '../../../../src/raster-bands';
import { tileLonLatBounds, tileMercatorBounds } from '../../../../src/tile-index';
import { cogFixture, cogResponse } from '../../../fixtures/cog';

/** Reads a GeoTIFF, draws it with the production shader and recolors it, checking pixels. */
async function runWebGpuCases() {
    const assert = (value: boolean, message: string) => { if (!value) throw new Error(message); };
    const target = { z: 10, x: 301, y: 385 };
    const { minX, minY, maxX, maxY } = tileMercatorBounds(target);
    // Values run from 0 to 303 by 100 per row; row 1, column 1 is missing.
    const bytes = cogFixture({ bounds: [minX, minY, maxX, maxY], sizes: [4], noData: 101 });
    const nativeFetch = window.fetch;
    let requests = 0;
    window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (!String(input).startsWith('https://autark-cog.test/')) return nativeFetch(input, init);
        requests++;
        return cogResponse(bytes, init);
    }) as typeof fetch;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:128px;height:128px';
    document.body.append(canvas);
    const map = new AutkMap(canvas, { showUi: false, crs: 'EPSG:3857' });
    const resources: Array<{ destroy(): void }> = [];
    try {
        await map.init();
        const renderer = map.renderer;
        renderer.resize(128, 128, 1);
        map.camera.resize(128, 128);
        const device = renderer.device;
        device.pushErrorScope('validation');
        const texture = (format: GPUTextureFormat, sampleCount: number, copy = false) => {
            const result = device.createTexture({ size: [128, 128], format, sampleCount,
                usage: GPUTextureUsage.RENDER_ATTACHMENT | (copy ? GPUTextureUsage.COPY_SRC : 0) });
            resources.push(result);
            return result;
        };
        const output = texture(renderer.canvasFormat, 1, true);
        const color = texture(renderer.canvasFormat, renderer.sampleCount);
        const depth = texture('depth32float', renderer.sampleCount);
        const readback = device.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
        resources.push(readback);

        const { west, east } = tileLonLatBounds(target);
        const [, latitude] = crsToLonLat('EPSG:3857', minX, (minY + maxY) / 2);
        // One tile, 256 reference pixels wide, exactly fills the 128-pixel canvas.
        map.setView({ center: { longitude: (west + east) / 2, latitude }, zoom: target.z - 1 });
        const red = { r: 255, g: 0, b: 0, alpha: 1 }, green = { r: 0, g: 255, b: 0, alpha: 1 }, blue = { r: 0, g: 0, b: 255, alpha: 1 };
        const source = await createCogTileSource({ url: 'https://autark-cog.test/a.tif', attribution: 'Test', minZoom: 9, maxZoom: 10 });
        const step: RasterColorStyle = { band: 0, interpolation: 'step', stops: [{ value: 0, color: red }, { value: 200, color: blue }] };
        map.loadTiles('cog', { source, colorStyle: step });
        const layer = map.layerManager.searchByLayerId('cog') as TileLayer;

        async function pixels() {
            renderer.start();
            map.camera.update();
            layer.prepareRender(map.camera, [128, 128]);
            const pass = renderer.commandEncoder.beginRenderPass({
                colorAttachments: [{ view: color.createView(), resolveTarget: output.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
                depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 },
            });
            layer.renderPass(map.camera, pass);
            pass.end();
            renderer.commandEncoder.copyTextureToBuffer({ texture: output }, { buffer: readback, bytesPerRow: 512 }, [128, 128]);
            renderer.finish();
            await readback.mapAsync(GPUMapMode.READ);
            const data = new Uint8Array(readback.getMappedRange()).slice();
            readback.unmap();
            /** Color at the middle of a file pixel. */
            return (row: number, column: number) => {
                const p = data.slice((row * 32 + 16) * 512 + (column * 32 + 16) * 4).slice(0, 4);
                return renderer.canvasFormat.startsWith('bgra') ? [p[2]!, p[1]!, p[0]!, p[3]!] : [...p];
            };
        }
        const near = (actual: number[], expected: number[], message: string) =>
            assert(actual.every((n, i) => Math.abs(n - expected[i]!) <= 3), `${message}: got ${actual}, expected ${expected}`);

        const deadline = performance.now() + 10000;
        do {
            await pixels();
            await new Promise(resolve => setTimeout(resolve, 20));
            assert(performance.now() < deadline, `Tiles did not load: ${JSON.stringify(map.getTileStats('cog'))}`);
        } while (!map.getTileStats('cog')?.readyTiles || !map.getTileStats('cog')?.idle);

        let at = await pixels();
        near(at(0, 0), [255, 0, 0, 255], 'First step');
        near(at(1, 3), [255, 0, 0, 255], 'Step holds its color');
        near(at(2, 0), [0, 0, 255, 255], 'Step changes at its value');
        near(at(1, 1), [0, 0, 0, 0], 'No data is transparent');

        const loaded = requests;
        map.setRasterColorStyle('cog', { band: 0, stops: [{ value: 0, color: red }, { value: 200, color: green }] });
        at = await pixels();
        near(at(1, 0), [128, 128, 0, 255], 'Linear midpoint');
        near(at(3, 0), [0, 255, 0, 255], 'Above the last stop');
        map.setRasterColorStyle('cog', { band: 1, interpolation: 'step', stops: [{ value: -1000, color: green }, { value: -150, color: { ...blue, alpha: 0.5 } }] });
        at = await pixels();
        near(at(0, 0), [0, 0, 128, 128], 'Second band, translucent');
        near(at(3, 3), [0, 255, 0, 255], 'Second band');
        expect(() => map.setRasterColorStyle('cog', { ...step, band: 7 })).toThrow(/band/);
        expect(() => map.updateRasterBand('cog', { band: 2 ** 32 })).toThrow(/band/);
        near((await pixels())(3, 3), [0, 255, 0, 255], 'Invalid selection changed the displayed band');
        map.updateRasterBand('cog', { band: 0 });
        map.updateColorMap('cog', { colorMap: {
            type: 'sequential', colors: ['#ff0000', '#0000ff'],
            domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 200] },
        } });
        map.updateRenderInfo('cog', { isColorMap: true });
        expect(map.controls.legend.getState()?.labels.map(Number)).toEqual([0, 200]);
        near((await pixels())(1, 0), [128, 0, 128, 255], 'Shared scale midpoint');
        map.updateRasterBand('cog', { band: 1 });
        near((await pixels())(3, 3), [255, 0, 0, 255], 'Shared scale on the second band');
        map.controls.layers.setInteraction('cog', true, true);
        map.setSelection('cog', [target]);
        expect((await pixels())(1, 1)[3]).toBeGreaterThan(0);
        expect(map.controls.legend.getState()?.labels.map(Number)).toEqual([0, 200]);
        map.updateRasterBand('cog', { band: 0 });
        expect(layer.selectedTiles.has(target)).toBe(true);
        map.setRasterColorStyle('cog', step);
        expect(layer.selectedTiles.has(target)).toBe(true);
        map.setSelection('cog', []);
        near((await pixels())(1, 1), [0, 0, 0, 0], 'Clearing restores NoData');
        expect(map.controls.legend.getState()).toBeNull();
        assert(requests === loaded, 'Recoloring requested data');

        const error = await device.popErrorScope();
        assert(!error, `WebGPU validation: ${error?.message}`);
        return { checks: ['step and linear colors', 'missing data', 'band switch without requests'] };
    } finally {
        window.fetch = nativeFetch;
        resources.forEach(resource => resource.destroy());
        map.destroy();
        canvas.remove();
    }
}

test('band tiles draw and recolor on the GPU', gpuCase(runWebGpuCases));
