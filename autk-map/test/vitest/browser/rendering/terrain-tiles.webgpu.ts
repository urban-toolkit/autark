import { allocateFeatureId } from '@urban-toolkit/autk-core';
import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { AutkMap } from '../../../../src/map';
import type { Triangles3DLayer } from '../../../../src/layer-triangles3D';
import type { TileHeightSource } from '../../../../src/height-source-tiles';
import type { TerrainMapRenderPath } from '../../../../src/map-terrain';
import heightLookup from '../../../../src/shaders/height-lookup.wgsl';

/** Native DEM decoding, streamed GPU updates, complete terrain rendering, and picking. */
async function runTerrainCases(pixelRatio: number, crs = 'EPSG:3395') {
    const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };
    const nativeFetch = window.fetch;
    const checks: string[] = [];
    let allowDem = false;
    let elevation = 40;
    const waiting: Array<() => void> = [];
    async function imageBlob(height?: number) {
        const canvas = new OffscreenCanvas(16, 16);
        const context = canvas.getContext('2d')!;
        const value = (height ?? 0) + 32768;
        context.fillStyle = height === undefined ? '#308040' : `rgb(${Math.floor(value / 256)},${value % 256},0)`;
        context.fillRect(0, 0, 16, 16);
        return canvas.convertToBlob({ type: 'image/png' });
    }
    const imagery = await imageBlob();
    const dem = new Map([[40, await imageBlob(40)], [90, await imageBlob(90)]]);
    window.fetch = ((input: RequestInfo | URL, options?: RequestInit) => {
        const url = String(input);
        if (url.startsWith('https://imagery.test/')) return Promise.resolve(new Response(imagery));
        if (!url.startsWith('https://dem.test/')) return nativeFetch(input, options);
        if (allowDem) return Promise.resolve(new Response(dem.get(elevation)!));
        return new Promise<Response>((resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
            waiting.push(() => resolve(new Response(dem.get(elevation)!)));
        });
    }) as typeof fetch;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'width:128px;height:128px';
    document.body.append(canvas);
    const map = new AutkMap(canvas, { showUi: false, crs });
    const owned: Array<{ destroy(): void }> = [];
    const source = { urlTemplate: 'https://dem.test/{z}/{x}/{y}.png', encoding: 'terrarium' as const,
        tileSize: 16, minZoom: 9, maxZoom: 14, attribution: 'Synthetic elevation' };
    const options = { source, levels: 3, windowSize: 16, overlaySize: 128 };
    try {
        await map.init();
        map.renderer.resize(128, 128, pixelRatio);
        const device = map.renderer.device;
        const errors: string[] = [];
        device.addEventListener('uncapturederror', event => errors.push(event.error.message));
        device.pushErrorScope('validation');
        map.setView({ center: { latitude: 0, longitude: 0 }, zoom: 15 });
        map.loadTerrain(options);
        assert(map.layerManager.layers.length === 0, 'Terrain-only initialization created an imagery layer');
        const path = () => (map as unknown as { _terrainRenderPath: TerrainMapRenderPath })._terrainRenderPath;
        const heights = () => (path() as unknown as { heightSource: TileHeightSource }).heightSource;
        const render = async () => { map.camera.update(); path().renderFrame(); await device.queue.onSubmittedWorkDone(); await new Promise(resolve => setTimeout(resolve, 10)); };
        const wait = async (predicate: () => boolean) => {
            const start = performance.now();
            while (!predicate()) { if (performance.now() - start > 20000) throw new Error('Terrain test timed out'); await render(); }
            await render();
        };
        assert(heights().heightAt(0, 0) === 0, 'Unloaded terrain must start at the fallback height');
        const selector = (path() as unknown as { terrainRenderer: { selectBlocks(...args: unknown[]): void } }).terrainRenderer;
        const select = selector.selectBlocks;
        let selections = 0;
        selector.selectBlocks = function (...args) { selections++; select.apply(this, args); };
        try { await render(); } finally { selector.selectBlocks = select; }
        assert(selections === 1, `Expected one LOD/seam selection per frame, received ${selections}`);
        checks.push('one terrain LOD and seam selection per frame');
        // The flow starts on the fallback plane. A delayed height update moves it without moving the camera.
        map.camera.resetCamera([0, 0, 1], [0, 0, 0], [0, -200, 200]);
        map.camera.update();
        const region = (x: number) => ({
            kind: 'region' as const,
            ring: [[x, 60], [x + 8, 60], [x + 8, 68], [x, 68], [x, 60]].map(([u, v]) => map.screenToLonLat(u, v)!),
        });
        const flow = map.createNamedSelection('Streamed flow');
        flow.addFlow({ from: region(24), to: region(96), a: map.screenToLonLat(28, 64)!, b: map.screenToLonLat(100, 64)! });
        const midpoint = map.screenToLonLat(64, 64)!;
        map.setSelectionTool('delete');
        await new Promise(requestAnimationFrame);
        allowDem = true;
        waiting.splice(0).forEach(resolve => resolve());
        await wait(() => !!map.getTerrainTileStats()?.complete);
        assert(Math.abs(heights().heightAt(0, 0) - 40) < 0.01, 'DEM did not update CPU heights');
        await new Promise(requestAnimationFrame);
        const elevated = map.lonLatToScreen(...midpoint)!;
        assert(Math.abs(elevated[1] - 64) > 10, 'The projected arrow should move outside the old hit radius');
        const { left, top } = canvas.getBoundingClientRect();
        const click = (y: number) => map.handleSelectionPointerDown(new PointerEvent('pointerdown', {
            button: 0, clientX: left + 64, clientY: top + y,
        }));
        assert(!click(64) && click(elevated[1]) && flow.flows.length === 0, 'Arrow hit path did not follow streamed heights');
        map.setSelectionTool('none');

        for (const projection of ['orthographic', 'perspective'] as const) {
            map.setView({ center: { latitude: 0, longitude: 0 }, zoom: 15, projection });
            map.camera.update();
            const point = map.screenToLonLat(88, 52);
            const screen = point && map.lonLatToScreen(...point);
            assert(!!screen && Math.hypot(screen[0] - 88, screen[1] - 52) < 0.01,
                `${projection} terrain returned the wrong pixel: ${screen}`);
        }
        checks.push('off-center terrain coordinates round trip in both camera projections');

        // Read the renderer's actual uploaded height texture through the production lookup shader.
        const terrain = () => (path() as unknown as { terrainRenderer: { heightTextureView: GPUTextureView; heightUniformBuffer: GPUBuffer } }).terrainRenderer;
        const result = device.createBuffer({ size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
        const readback = device.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        owned.push(result, readback);
        const module = device.createShaderModule({ code: `${heightLookup}
@group(0) @binding(0) var<uniform> terrainHeights: TerrainHeights;
@group(0) @binding(1) var terrainHeightTexture: texture_2d_array<f32>;
@group(0) @binding(2) var<storage, read_write> output: array<f32>;
@compute @workgroup_size(1) fn main() { output[0] = terrainHeight(vec2<f32>(0.0)); }` });
        const layout = device.createBindGroupLayout({ entries: [
            { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
            { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'unfilterable-float', viewDimension: '2d-array' } },
            { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        ] });
        const pipeline = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: 'main' } });
        const uploadedHeight = async () => {
            const group = device.createBindGroup({ layout, entries: [
                { binding: 0, resource: { buffer: terrain().heightUniformBuffer } },
                { binding: 1, resource: terrain().heightTextureView }, { binding: 2, resource: { buffer: result } },
            ] });
            const encoder = device.createCommandEncoder(); const pass = encoder.beginComputePass();
            pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(1); pass.end();
            encoder.copyBufferToBuffer(result, 0, readback, 0, 4); device.queue.submit([encoder.finish()]);
            await readback.mapAsync(GPUMapMode.READ);
            const value = new Float32Array(readback.getMappedRange())[0]!; readback.unmap(); return value;
        };
        assert(Math.abs(await uploadedHeight() - 40) < 0.01, 'Streaming DEM arrival did not update the real GPU texture');
        checks.push('native DEM decode, CPU-to-GPU streaming update, and production height lookup');

        // Capture actual terrain pixels before presentation, including terrain without imagery.
        const pixels = device.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        owned.push(pixels);
        const capture = async (x = 64, y = 64, draw = () => path().renderFrame()) => {
            const finish = map.renderer.finish.bind(map.renderer);
            map.renderer.finish = () => {
                map.renderer.commandEncoder.copyTextureToBuffer({ texture: canvas.getContext('webgpu')!.getCurrentTexture() }, { buffer: pixels, bytesPerRow: 512 }, [128, 128]);
                finish();
            };
            map.camera.update();
            try { draw(); } finally { map.renderer.finish = finish; }
            await pixels.mapAsync(GPUMapMode.READ);
            const bytes = new Uint8Array(pixels.getMappedRange()).slice(); pixels.unmap();
            const centre = (y * 128 + x) * 4;
            const offset = map.renderer.canvasFormat.startsWith('bgra') ? 2 : 0;
            return [bytes[centre + offset]!, bytes[centre + 1]!, bytes[centre + 2 - offset]!];
        };
        map.style.setCustomStyle({ surface: '#dd6633', background: '#112244', water: '#336699', parks: '#559955',
            roads: '#eeeeee', buildings: '#aaaaaa', points: '#555555', polylines: '#777777', polygons: '#999999' });
        const bare = await capture();
        assert(bare[0]! > bare[2]! + 30, `Terrain without imagery was invisible: ${bare}`);
        checks.push('terrain-only initialization and shaded surface pixel readback');
        const eyeBeforeImagery = [...map.camera.getEye()];
        map.loadTiles('imagery', {
            source: { urlTemplate: 'https://imagery.test/{z}/{x}/{y}.png', attribution: 'Synthetic imagery', maxZoom: 15 } });
        assert(map.camera.getEye().every((v, i) => v === eyeBeforeImagery[i]), 'Adding imagery reset the terrain view');
        await wait(() => (map.getTileStats('imagery')?.readyTiles ?? 0) > 0 && map.getTileStats('imagery')?.missingTiles === 0);
        const color = await capture();
        assert(color[1]! > color[0]! + 15, `Imagery did not render through the terrain fragment path: ${color}; ${errors}`);
        map.updateRenderInfo('imagery', { isSkip: true });
        const hidden = await capture();
        assert(hidden[0]! > hidden[2]! + 30, 'Hiding imagery also hid terrain');
        map.updateRenderInfo('imagery', { isSkip: false });
        checks.push('independent imagery loading and visibility without changing terrain or camera');

        map.loadMesh('roof', { geometry: [{ position: new Float32Array([-200, -200, 200, 200, -200, 200, 200, 200, 200, -200, 200, 200]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]) }],
            components: [{ autkId: allocateFeatureId(), nPoints: 4, nTriangles: 2 }], type: 'buildings' });
        map.updateRenderInfo('roof', { isClick: true, pickedComps: [64, 64] });
        const roof = map.layerManager.searchByLayerId('roof') as Triangles3DLayer;
        await wait(() => roof.highlightedIds.length > 0);
        const pickingPass = map.renderer.pickingPassVersion;
        map.updateRenderInfo('roof', { pickedComps: [64, 64] });
        await wait(() => roof.highlightedIds.length === 0);
        assert(map.renderer.pickingPassVersion === pickingPass, 'Stable terrain roof did not reuse its picking image');
        checks.push('streamed terrain-aware buildings, composition, and cached picking readback');

        const previous = path(); const eye = map.camera.getEye();
        const createTexture = device.createTexture;
        device.createTexture = function (descriptor) {
            if (descriptor.label === 'Terrain height texture array') throw new Error('Synthetic allocation failure');
            return createTexture.call(device, descriptor);
        };
        try { map.loadTerrain({ ...options, overlaySize: 256 }); throw new Error('Failure was not propagated'); }
        catch (error) { assert(String(error).includes('Synthetic allocation failure'), String(error)); }
        finally { device.createTexture = createTexture; }
        assert(path() === previous && map.camera.getEye().every((v, i) => v === eye[i]), 'Failed replacement changed the active terrain or camera');
        await render();
        elevation = 90; map.loadTerrain(options);
        await wait(() => !!map.getTerrainTileStats()?.complete);
        assert(Math.abs(await uploadedHeight() - 90) < 0.01, 'Terrain replacement retained old GPU heights');
        map.removeTerrain();
        assert(map.getTerrainTileStats() === null, 'Terrain disable retained the streaming source');
        checks.push('failed replacement rollback, successful replacement, and terrain disable');
        map.loadTerrain({ source: { collection: { type: 'FeatureCollection', bbox: [-700.5, -600.25, 700.5, 600.25], features: [{
            type: 'Feature', geometry: null, properties: { rasterResX: 2, rasterResY: 2, band: [80, 80, 80, 80] },
        }] }, property: 'band' } });
        await render();
        assert(Math.abs(await uploadedHeight() - 80) < 0.01, 'Existing fixed-heightfield terrain did not reach the shared GPU path');
        assert(map.getTerrainTileStats() === null, 'GeoTIFF terrain must not expose streaming statistics');
        map.removeTerrain();
        checks.push('existing GeoTIFF terrain and nonzero grid origin through the complete GPU path');

        if (pixelRatio === 1 && crs === 'EPSG:3395') {
            map.removeLayer('roof');
            const flat = (map as unknown as { _flatRenderPath: { renderFrame(): void } })._flatRenderPath;
            for (const projection of ['perspective', 'orthographic'] as const) {
                map.setView({ center: { latitude: 0, longitude: 0 }, zoom: 15, projection });
                let reference: number[] = [];
                for (let attempt = 0; attempt < 100; attempt++) {
                    reference = await capture(16, 64, () => flat.renderFrame());
                    if (reference[1]! > reference[0]! + 20 && reference[1]! > reference[2]! + 20) break;
                    await new Promise(resolve => setTimeout(resolve, 10));
                }
                assert(reference[1]! > reference[2]! + 20, `Flat imagery did not load: ${reference}`);
                map.loadTerrain({ source: { collection: { type: 'FeatureCollection', bbox: [-80, -80, 80, 80], features: [{
                    type: 'Feature', geometry: null, properties: { rasterResX: 2, rasterResY: 2, band: [-40, -40, -40, -40] },
                }] }, property: 'band' } });
                const edge = await capture(16, 64);
                assert(edge.every((channel, index) => Math.abs(channel - reference[index]!) <= 2),
                    `${projection}: fixed terrain cut off imagery outside the DEM: ${edge}; flat: ${reference}`);
                const draped = await capture();
                assert(draped[1]! > draped[0]! + 15 && draped[1]! < reference[1]! - 2,
                    `${projection}: shaded imagery below sea level did not cover the flat imagery: ${draped}`);
                map.updateRenderInfo('imagery', { isSkip: true });
                const hiddenEdge = await capture(16, 64);
                assert(hiddenEdge[2]! > hiddenEdge[1]!, `${projection}: hidden imagery remained outside the DEM: ${hiddenEdge}`);
                map.updateRenderInfo('imagery', { isSkip: false });
                map.removeTerrain();

                map.setView({ center: { latitude: 0, longitude: 0 }, zoom: 8, projection });
                map.loadTerrain({ ...options, levels: 1 });
                await wait(() => !!map.getTerrainTileStats()?.complete && map.getTileStats('imagery')?.missingTiles === 0);
                const streamedEdge = await capture(16, 64);
                assert(streamedEdge.every((channel, index) => Math.abs(channel - reference[index]!) <= 2),
                    `${projection}: streamed terrain cut off imagery outside the active mesh: ${streamedEdge}; flat: ${reference}`);
                const streamedCenter = await capture();
                assert(streamedCenter[1]! > streamedCenter[0]! + 15 && streamedCenter[1]! < reference[1]! - 2,
                    `${projection}: streamed terrain did not shade the draped imagery: ${streamedCenter}`);
                map.removeTerrain();
            }
            checks.push('fixed and streamed terrain preserve imagery coverage beyond the mesh in both projections');
        }
        const error = await device.popErrorScope(); if (error) errors.push(error.message);
        assert(errors.length === 0, errors.join('\n'));
        return { status: 'passed', checks: checks.map(check => `${crs}, DPR ${pixelRatio}: ${check}`) };
    } finally {
        map.destroy(); owned.forEach(resource => resource.destroy()); canvas.remove(); window.fetch = nativeFetch;
    }
}

for (const [crs, ratio] of [['EPSG:3395', 1], ['EPSG:3395', 2], ['EPSG:32631', 1]] as const) {
    test(`streamed terrain and picking in ${crs} at DPR ${ratio}`, gpuCase(() => runTerrainCases(ratio, crs)));
}
