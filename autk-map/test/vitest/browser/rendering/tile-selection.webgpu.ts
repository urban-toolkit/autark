import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { AutkMap } from '../../../../src/map';
import type { TileSelection } from '../../../../src/tile-set';
import { MapEvent } from '../../../../src/types-events';

const SIZE = 256;

/** Selected and hovered tiles on a real GPU: drawn in the map's colors, and no trace on a map that selects nothing. */
async function runWebGpuCases() {
    const checks: string[] = [];
    const host = document.createElement('div');
    host.style.cssText = `position:relative;width:${SIZE}px;height:${SIZE}px`;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = `width:${SIZE}px;height:${SIZE}px`;
    host.append(canvas);
    document.body.append(host);

    // Every tile is the same gray, so the marks alone change a pixel.
    const image = new OffscreenCanvas(64, 64);
    const context = image.getContext('2d')!;
    context.fillStyle = '#404040';
    context.fillRect(0, 0, 64, 64);
    const gray = await image.convertToBlob({ type: 'image/png' });
    const nativeFetch = window.fetch;
    window.fetch = ((input: RequestInfo | URL, options?: RequestInit) => String(input).startsWith('https://autark-tiles.test/')
        ? Promise.resolve(new Response(gray)) : nativeFetch(input, options)) as typeof fetch;

    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false });
    let readback: GPUBuffer | undefined;
    try {
        await map.init();
        map.renderer.resize(SIZE, SIZE, 1);
        map.camera.resize(SIZE, SIZE);
        map.style.setHighlightColor('#00ff00');
        map.style.setHoverColor('#ff0000');
        // Four tiles of zoom 2 meet in the middle of the canvas: numbers 5 and 6, and 9 and 10 under them.
        map.setView({ center: { latitude: 0, longitude: 0 }, zoom: 2.1 });
        map.loadTiles('photo', { source: { urlTemplate: 'https://autark-tiles.test/{z}/{x}/{y}.png', attribution: 'Synthetic tiles', maxZoom: 4 }, pickZoom: 2 });

        const { device, canvasFormat } = map.renderer;
        const errors: string[] = [];
        device.addEventListener('uncapturederror', event => errors.push(event.error.message));
        readback = device.createBuffer({ size: SIZE * SIZE * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const flatPath = (map as unknown as { _flatRenderPath: { renderFrame(): void } })._flatRenderPath;
        async function frame(): Promise<Uint8Array> {
            const finish = map.renderer.finish.bind(map.renderer);
            map.renderer.finish = () => {
                map.renderer.commandEncoder.copyTextureToBuffer({ texture: canvas.getContext('webgpu')!.getCurrentTexture() },
                    { buffer: readback!, bytesPerRow: SIZE * 4 }, [SIZE, SIZE]);
                finish();
            };
            try { flatPath.renderFrame(); } finally { map.renderer.finish = finish; }
            await readback!.mapAsync(GPUMapMode.READ);
            const bytes = new Uint8Array(readback!.getMappedRange()).slice();
            readback!.unmap();
            return bytes;
        }
        const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); checks.push(what); };
        const same = (a: Uint8Array, b: Uint8Array) => a.every((value, i) => value === b[i]);
        const colorAt = (bytes: Uint8Array, x: number, y: number): number[] => {
            const [a, green, c] = bytes.subarray((y * SIZE + x) * 4);
            return canvasFormat.startsWith('bgra') ? [c!, green!, a!] : [a!, green!, c!];
        };
        const near = (color: number[], expected: number[]) => color.every((value, i) => Math.abs(value - expected[i]!) <= 4);

        for (let tries = 0; map.getTileStats('photo')!.readyTiles === 0 || map.getTileStats('photo')!.missingTiles > 0; tries++) {
            if (tries > 500) throw new Error(`Tiles did not load: ${JSON.stringify(map.getTileStats('photo'))}`);
            await frame();
            await new Promise(resolve => setTimeout(resolve, 10));
        }
        const plain = await frame();
        check(near(colorAt(plain, 64, 64), [64, 64, 64]), 'the image of the tiles is drawn');

        map.updateRenderInfo('photo', { isClick: true, isHover: true });
        check(same(await frame(), plain), 'a map that has not selected yet draws the same frame');

        // A double-click in the north-west tile, and a hover over the south-east one.
        const sent = new Promise<TileSelection>(resolve => {
            map.events.on(MapEvent.CLICK, event => { if (event.kind === 'tile') resolve(event.selection); });
        });
        const { left, top } = canvas.getBoundingClientRect();
        canvas.dispatchEvent(new MouseEvent('dblclick', { clientX: left + 64, clientY: top + 64 }));
        await frame();
        check((await sent).has({ z: 2, x: 1, y: 1 }), 'a double-click selects the tile under it');
        map.setHover('photo', [{ z: 2, x: 1, y: 1 }]);
        check(near(colorAt(await frame(), 64, 64), [110, 49, 49]), 'a tile that is selected and hovered has the hover color alone');
        map.setHover('photo', [{ z: 2, x: 2, y: 2 }]);
        const marked = await frame();
        check(near(colorAt(marked, 64, 64), [49, 110, 49]), 'a selected tile has the highlight color over its image');
        check(near(colorAt(marked, 192, 192), [110, 49, 49]), 'a hovered tile has the hover color over its image');
        check(near(colorAt(marked, 192, 64), [64, 64, 64]), 'the tiles beside them are as before');
        check(near(colorAt(marked, 127, 64), [3, 245, 3]), 'a selected tile has an outline in the highlight color');
        check(near(colorAt(marked, 128, 192), [245, 3, 3]), 'a hovered tile has an outline in the hover color');

        map.updateRenderInfo('photo', { opacity: 0 });
        const faded = await frame();
        const background = colorAt(faded, 192, 64);
        check(near(colorAt(faded, 64, 64), background.map((value, i) => value * 0.76 + [0, 255, 0][i]! * 0.24)), 'the marks do not fade with the layer');

        map.updateRenderInfo('photo', { opacity: 1 });
        map.setHover('photo', []);
        map.setSelection('photo', []);
        check(same(await frame(), plain), 'the frame is as before once nothing is selected or hovered');
        if (errors.length) throw new Error(errors.join('\n'));
        return { status: 'passed', checks };
    } finally {
        readback?.destroy();
        map.destroy();
        window.fetch = nativeFetch;
        host.remove();
    }
}

test('tile selection', gpuCase(runWebGpuCases));
