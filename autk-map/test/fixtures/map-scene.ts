import { gpuCase } from '../../../test/fixtures/webgpu';
import { Camera } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry } from 'geojson';
import { AutkMap, MapEvent, type MapClickEventData, type MapOptions } from '../../src';
import type { SpriteLayer } from '../../src/layer-sprite';
import { PipelineBuildingSSAO } from '../../src/pipeline-triangle-ssao';
import type { Layer } from '../../src/layer';
import type { Triangles3DLayer } from '../../src/layer-triangles3D';

export const assert = (condition: boolean, message: string) => { if (!condition) throw new Error(message); };

/** Use a fresh map for every case and report asynchronous validation errors with the owning test. */
export function mapCase(run: (scene: Scene) => Promise<void>, options: MapOptions = {}) {
    return gpuCase(async () => {
        const canvas = document.createElement('canvas');
        canvas.style.cssText = 'width:128px;height:128px';
        const host = document.createElement('div');
        host.style.cssText = 'width:128px;height:128px';
        host.append(canvas);
        document.body.append(host);
        const map = new AutkMap(canvas, { showUi: false, ...options });
        const resources: Array<{ destroy(): void }> = [];
        try {
            await map.init();
            const renderer = map.renderer;
            const device = renderer.device;
            renderer.resize(128, 128, 1);
            device.pushErrorScope('validation');
            const errors: string[] = [];
            const record = (event: GPUUncapturedErrorEvent) => errors.push(event.error.message);
            device.addEventListener('uncapturederror', record);
            try {
                await run(sceneFor(map, host, resources));
                await device.queue.onSubmittedWorkDone();
            } finally {
                device.removeEventListener('uncapturederror', record);
                const validation = await device.popErrorScope();
                if (validation) errors.push(validation.message);
            }
            assert(errors.length === 0, errors.join('\n'));
            return { status: 'passed' };
        } finally {
            for (const resource of resources) resource.destroy();
            map.destroy();
            host.remove();
        }
    });
}

export type Scene = ReturnType<typeof sceneFor>;

function sceneFor(map: AutkMap, host: HTMLDivElement, resources: Array<{ destroy(): void }>) {
    const { renderer, canvas } = map;
    const device = renderer.device;
    const flat = (map as unknown as { _flatRenderPath: { renderFrame(pickOnly?: boolean): void } })._flatRenderPath;
    const texture = (format: GPUTextureFormat, sampleCount = 1, copy = false) => {
        const target = device.createTexture({ size: [128, 128], format, sampleCount,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | (copy ? GPUTextureUsage.COPY_SRC : 0) });
        resources.push(target);
        return target;
    };
    const output = texture(renderer.canvasFormat, 1, true);
    const multisampled = texture(renderer.canvasFormat, renderer.sampleCount);
    const depth = texture('depth32float', renderer.sampleCount);
    const readback = device.createBuffer({ size: 128 * 512, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    resources.push(readback);
    const layer = (id: string) => map.layerManager.searchByLayerId(id)!;
    const orderedLayers = () => map.getLayerOrder().map(layer);
    const camera = new Camera();
    camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 13.036753]);
    camera.resize(128, 128);

    async function pixels(layers: Layer[], pick?: Layer, buildings: Triangles3DLayer[] = [], view = camera) {
        renderer.start();
        if (buildings.length) {
            const geometryPass = PipelineBuildingSSAO.beginSharedGeometryPass(renderer);
            for (const building of buildings) building.renderSceneGeometry(view, geometryPass);
            geometryPass.end();
        }
        const pass = renderer.commandEncoder.beginRenderPass({
            colorAttachments: [{ view: multisampled.createView(), resolveTarget: output.createView(),
                loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
            depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 },
        });
        for (const target of layers) target.renderPass(view, pass);
        if (buildings.length) PipelineBuildingSSAO.compositeSharedPass(renderer, pass);
        pass.end();
        if (pick) {
            const pickPass = renderer.beginPickingRenderPass();
            pick.renderPickingPass(view, pickPass);
            pickPass.end();
        }
        renderer.commandEncoder.copyTextureToBuffer({ texture: pick ? renderer.pickingTexture : output },
            { buffer: readback, bytesPerRow: 512 }, [128, 128]);
        renderer.finish();
        await readback.mapAsync(GPUMapMode.READ);
        const data = new Uint8Array(readback.getMappedRange()).slice();
        readback.unmap();
        return data;
    }
    /** Draws one whole frame, with terrain when there is some, and reads the canvas. */
    async function frame() {
        const { _terrainRenderPath: terrain } = map as unknown as { _terrainRenderPath: { renderFrame(): void } | null };
        const finish = renderer.finish;
        renderer.finish = () => {
            renderer.commandEncoder.copyTextureToBuffer({ texture: canvas.getContext('webgpu')!.getCurrentTexture() },
                { buffer: readback, bytesPerRow: 512 }, [128, 128]);
            finish.call(renderer);
        };
        try {
            (terrain ?? flat).renderFrame();
        } finally {
            renderer.finish = finish;
        }
        await readback.mapAsync(GPUMapMode.READ);
        const data = new Uint8Array(readback.getMappedRange()).slice();
        readback.unmap();
        return data;
    }
    const rgba = (data: Uint8Array, x: number, y: number) => {
        const pixel = Array.from(data.slice((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
        return renderer.canvasFormat.startsWith('bgra') ? [pixel[2], pixel[1], pixel[0], pixel[3]] : pixel;
    };
    const near = (actual: number[], expected: number[], name: string) => {
        assert(actual.every((value, i) => Math.abs(value - expected[i]) <= 2), `${name}: ${actual} != ${expected}`);
    };
    const identical = (a: Uint8Array, b: Uint8Array, name: string) => {
        assert(a.every((value, i) => value === b[i]), name);
    };
    async function stateUploads(draw: () => Promise<Uint8Array>, expected: string[]) {
        const queue = device.queue;
        const write = queue.writeBuffer;
        const uploads: string[] = [];
        queue.writeBuffer = (buffer, ...args) => {
            if (!/matrix|point size/i.test(buffer.label)) uploads.push(buffer.label);
            return Reflect.apply(write, queue, [buffer, ...args]);
        };
        try {
            const result = await draw();
            assert(uploads.sort().join(',') === [...expected].sort().join(','),
                `Expected only ${expected.join(', ')}; uploaded ${uploads.join(', ')}`);
            return result;
        } finally {
            queue.writeBuffer = write;
        }
    }
    return {
        map, host, canvas, flat, renderer, device, resources, output, multisampled, depth, readback,
        layer, orderedLayers, pixels, frame, rgba, near, identical, stateUploads,
    };
}

/** A/B/C in source order, A/C on the GPU. The center pixel belongs to C. */
export function sparsePoints({ map, layer, flat }: Scene) {
    map.setView({ center: { longitude: 0, latitude: 0 } });
    map.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 13.036753]);
    map.camera.resize(128, 128);
    map.camera.update();
    const abc: FeatureCollection<Geometry | null> = {
        type: 'FeatureCollection',
        features: ['A', 'B', 'C'].map((name, i) => ({
            type: 'Feature', autkId: 41 + i, properties: { name },
            geometry: i === 1 ? null : { type: 'Point', coordinates: [i === 0 ? -3 : 0, 0] },
        })),
    };
    map.loadCollection('abc', { collection: abc, type: 'points' });
    map.updateRenderInfo('abc', { isClick: true, isHover: true, pointSize: 1 });
    const sprites = layer('abc') as SpriteLayer;
    const pickCenter = () => new Promise<MapClickEventData>(resolve => {
        const picked = (event: MapClickEventData) => {
            map.events.off(MapEvent.CLICK, picked);
            resolve(event);
        };
        map.events.on(MapEvent.CLICK, picked);
        sprites.layerRenderInfo.pickedComps = [64, 64];
        sprites.layerRenderInfo.pickGesture = 'click';
        flat.renderFrame(true);
    });
    return { abc, sprites, pickCenter };
}
