import { applyCollectionChanges } from '@urban-toolkit/autk-core';
import type { LayerType } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry } from 'geojson';
import type { Mock, MockInstance } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraMotion, ColorMapInterpolator, DEFAULT_WORKSPACE_CRS, lonLatToCrs, reprojectPosition } from '@urban-toolkit/autk-core';
import { AutkMap } from '../../../../src/map';
import { FlatMapRenderPath } from '../../../../src/map-flat';
import { TileLayer } from '../../../../src/layer-tiles';
import { RasterLayer } from '../../../../src/layer-raster';
import { Triangles2DLayer } from '../../../../src/layer-triangles2D';
import { Triangles3DLayer } from '../../../../src/layer-triangles3D';
import { SpriteLayer } from '../../../../src/layer-sprite';
import { PolylineLayer } from '../../../../src/layer-polyline';
import { Renderer } from '../../../../src/renderer';
import { PipelineBuildingSSAO } from '../../../../src/pipeline-triangle-ssao';
import { AutkMapUi } from '../../../../src/map-ui';
import { TERRAIN_TILE_SOURCES } from '../../../../src/terrain-tile-source';
import { isStreamingHeightSource, type StaticHeightSource } from '../../../../src/height-source';
import { TerrainRenderer } from '../../../../src/renderer-terrain';
import { MapEvent } from '../../../../src/types-events';

/** Stand-in for the terrain render path, which needs a GPU device; it records how the map drives it. */
interface FakeTerrainPath {
    destroy: Mock;
    args: unknown[];
    renderFrame: Mock;
}

const terrainPaths = vi.hoisted((): FakeTerrainPath[] => []);

vi.mock('../../../../src/map-terrain', () => ({
    TerrainMapRenderPath: class {
        readonly renderFrame = vi.fn();
        readonly resetCamera = vi.fn();
        readonly updateDebug = vi.fn();
        readonly toggleOverlayBoundsDebug = vi.fn();
        readonly destroy = vi.fn();
        readonly args: unknown[];

        constructor(...args: unknown[]) {
            this.args = args;
            terrainPaths.push(this);
        }
    },
}));

type Listener = (event: Record<string, unknown>) => void;

/** Minimal event target: listeners run in registration order for events fired on it. */
class FakeTarget {
    private readonly listeners = new Map<string, Listener[]>();

    addEventListener(type: string, listener: Listener): void {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
    }

    removeEventListener(type: string, listener: Listener): void {
        this.listeners.set(type, (this.listeners.get(type) ?? []).filter((candidate) => candidate !== listener));
    }

    fire(type: string, init: Record<string, unknown> = {}): void {
        const event = { type, target: this, preventDefault: () => undefined, stopPropagation: () => undefined, ...init };
        for (const listener of this.listeners.get(type) ?? []) {
            listener(event);
        }
    }
}

/** Canvas with the layout, style and focus members the map's event handlers use. */
class FakeCanvas extends FakeTarget {
    width = 400;
    height = 300;
    offsetWidth = 400;
    offsetHeight = 300;
    clientWidth = 400;
    clientHeight = 300;
    offsetTop = 0;
    offsetLeft = 0;
    tabIndex = -1;
    private readonly styleProperties = new Map<string, string>();
    readonly style = {
        touchAction: '',
        outline: '',
        getPropertyValue: (name: string) => this.styleProperties.get(name) ?? '',
        setProperty: (name: string, value: string) => {
            this.styleProperties.set(name, value);
        },
    };

    getBoundingClientRect() {
        return { left: 0, top: 0, width: this.offsetWidth, height: this.offsetHeight };
    }

    focus(): void {
        // Pointer presses focus the canvas; nothing to do here.
    }
}

/** Browser frames under test control: a callback requested during a frame runs in the next one. */
class FakeFrames {
    now = 1000;
    private nextId = 1;
    private readonly callbacks = new Map<number, FrameRequestCallback>();

    install(): void {
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            this.callbacks.set(this.nextId, callback);
            return this.nextId++;
        });
        vi.stubGlobal('cancelAnimationFrame', (id: number) => {
            this.callbacks.delete(id);
        });
    }

    /** Callbacks waiting for the next frame. */
    get pending(): number {
        return this.callbacks.size;
    }

    /** Runs `count` frames, 20 ms apart. A callback cancelled earlier in a frame does not run. */
    run(count = 1): void {
        for (let frame = 0; frame < count; frame++) {
            this.now += 20;
            for (const id of [...this.callbacks.keys()]) {
                const callback = this.callbacks.get(id);
                if (!callback) {
                    continue;
                }
                this.callbacks.delete(id);
                callback(this.now);
            }
        }
    }
}

const square: FeatureCollection = {
    type: 'FeatureCollection',
    features: [{
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]] },
        properties: { value: 3 },
    }],
};

/** A 2 x 2 raster, usable as a raster layer and as terrain heights. */
function raster(values: number[]): FeatureCollection<Geometry | null> {
    return {
        type: 'FeatureCollection',
        bbox: [0, 0, 100, 100],
        features: [{ type: 'Feature', geometry: null, properties: { rasterResX: 2, rasterResY: 2, band: values } }],
    };
}

let frames: FakeFrames;
let windowTarget: FakeTarget;
let documentTarget: FakeTarget;
let flatFrames: MockInstance;
let renderedEyes: number[][];

beforeEach(() => {
    frames = new FakeFrames();
    frames.install();
    windowTarget = Object.assign(new FakeTarget(), { devicePixelRatio: 1 });
    documentTarget = new FakeTarget();
    vi.stubGlobal('window', windowTarget);
    vi.stubGlobal('document', documentTarget);
    terrainPaths.length = 0;
    renderedEyes = [];

    // Only the WebGPU boundary is replaced: scheduling, input handling, camera, layers and picking state are real.
    vi.spyOn(Renderer.prototype, 'init').mockResolvedValue(undefined);
    vi.spyOn(Renderer.prototype, 'readPickingResults').mockResolvedValue([0]);
    vi.spyOn(Triangles2DLayer.prototype, 'createPipeline').mockImplementation(() => undefined);
    vi.spyOn(RasterLayer.prototype, 'createPipeline').mockImplementation(() => undefined);
    flatFrames = vi.spyOn(FlatMapRenderPath.prototype, 'renderFrame').mockImplementation(function (this: any) {
        renderedEyes.push(this.camera.getEye());
        // Like the real frame: consume a pending pick and read its result back after submission.
        const pendingPick = this.picking.consumePendingPick();
        this.picking.resolvePickingReadback(pendingPick, pendingPick ? 0 : null);
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** Frames rendered so far by the flat path and by every terrain path. */
function renders(): number {
    return flatFrames.mock.calls.length
        + terrainPaths.reduce((sum, path) => sum + path.renderFrame.mock.calls.length, 0);
}

function flushPromises(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/** An initialized map with a polygon layer and a raster layer, not yet drawing. */
async function createMap(pickOn?: 'both'): Promise<{ map: AutkMap; canvas: FakeCanvas }> {
    const canvas = new FakeCanvas();
    const map = new AutkMap(canvas as unknown as HTMLCanvasElement, { showUi: false, pickOn });
    await map.init();
    map.loadCollection('parks', { collection: square, type: 'polygons' });
    map.loadCollection('heat', { collection: raster([1, 2, 3, 4]), type: 'raster', property: 'band' });
    return { map, canvas };
}

/** A map rendering on demand whose first frame has been drawn, so it is idle. */
async function idleOnDemandMap(): Promise<{ map: AutkMap; canvas: FakeCanvas }> {
    const created = await createMap();
    created.map.draw({ onDemand: true });
    frames.run(3);
    return created;
}

/** Pointer events reach the map through its document capture listeners, with the pressed element as target. */
function pointer(type: string, target: unknown, init: Record<string, unknown> = {}): void {
    documentTarget.fire(type, {
        target, pointerType: 'mouse', pointerId: 1, button: 0, buttons: 0, clientX: 0, clientY: 0, ...init,
    });
}

function drag(canvas: FakeCanvas, shiftKey: boolean): void {
    pointer('pointerdown', canvas, { buttons: 1, clientX: 100, clientY: 100 });
    pointer('pointermove', canvas, { buttons: 1, clientX: 140, clientY: 120, shiftKey });
    pointer('pointerup', canvas, { clientX: 140, clientY: 120 });
}

function pinch(canvas: FakeCanvas): void {
    const touch = { pointerType: 'touch', buttons: 1 };
    pointer('pointerdown', canvas, { ...touch, pointerId: 1, clientX: 100, clientY: 100 });
    pointer('pointerdown', canvas, { ...touch, pointerId: 2, clientX: 200, clientY: 100 });
    pointer('pointermove', canvas, { ...touch, pointerId: 2, clientX: 260, clientY: 100 });
    pointer('pointerup', canvas, { ...touch, pointerId: 2, clientX: 260, clientY: 100 });
    pointer('pointerup', canvas, { ...touch, pointerId: 1, clientX: 100, clientY: 100 });
}

type Change = (context: { map: AutkMap; canvas: FakeCanvas }) => void;

const changes: Array<[string, Change]> = [
    ['mouse wheel zoom', ({ canvas }) => canvas.fire('wheel', { deltaY: -120, clientX: 200, clientY: 150 })],
    ['mouse drag pan', ({ canvas }) => drag(canvas, false)],
    ['shift drag orbit', ({ canvas }) => drag(canvas, true)],
    ['two-finger pinch zoom', ({ canvas }) => pinch(canvas)],
    ['window resize', () => windowTarget.fire('resize')],
    ['camera reset with the r key', ({ canvas }) => canvas.fire('keyup', { key: 'r' })],
    ['style cycle with the s key', ({ canvas }) => canvas.fire('keyup', { key: 's' })],
    ['camera move from code', ({ map }) => map.camera.translate(0.05, 0)],
    ['resetCamera() call', ({ map }) => map.resetCamera()],
    ['layer added', ({ map }) => map.loadCollection('water', { collection: square, type: 'water' })],
    ['layer removed', ({ map }) => map.removeLayer('parks')],
    ['thematic update', ({ map }) => map.updateThematic('parks', { collection: square, property: 'properties.value' })],
    ['raster update', ({ map }) => map.updateRaster('heat', { collection: raster([4, 3, 2, 1]), property: 'band' })],
    ['colormap update', ({ map }) => map.updateColorMap('parks', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } })],
    ['colormap switched on', ({ map }) => map.updateRenderInfo('parks', { isColorMap: true })],
    ['opacity change', ({ map }) => map.updateRenderInfo('parks', { opacity: 0.4 })],
    ['visibility change', ({ map }) => map.updateRenderInfo('parks', { isSkip: true })],
    ['border toggle', ({ map }) => map.updateRenderInfo('parks', { showBorders: false })],
    ['highlight set from code', ({ map }) => map.setSelection('parks', [map.getFeatureIds('parks')[0]])],
    ['skipped features', ({ map }) => map.setSkipped('parks', [map.getFeatureIds('parks')[0]])],
    ['style set from code', ({ map }) => map.style.setPredefinedStyle('light')],
    ['highlight color set from code', ({ map }) => map.style.setHighlightColor('#ff0000')],
];

describe('on-demand rendering', () => {
    it.each([undefined, {}, { onDemand: true }])('draw(%j) renders once and then stays idle', async (options) => {
        const { map } = await createMap();
        const before = renders();

        map.draw(options);
        frames.run(5);

        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);
    });

    it.each(changes)('renders once more after a %s', async (_name, change) => {
        const context = await idleOnDemandMap();
        const before = renders();

        change(context);
        frames.run(3);

        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);
    });

    it('preserves requests made during rendering for a subsequent frame', async () => {
        const { map } = await idleOnDemandMap();
        flatFrames.mockImplementationOnce(() => {
            map.camera.translate(0.05, 0);
            map.requestRender();
        });
        const before = renders();

        map.requestRender();
        frames.run(3);

        expect(renders() - before).toBe(2);
        expect(frames.pending).toBe(0);
    });

    it('detaches the change listener when a layer is removed', async () => {
        const { map } = await idleOnDemandMap();
        const removed = map.layerManager.searchByLayerId('parks')!;
        map.removeLayer('parks');
        frames.run(3);
        const request = vi.spyOn(map, 'requestRender');
        const before = renders();

        removed.updateLayerRenderInfo({ opacity: 0.25 });
        frames.run(3);

        expect(request).not.toHaveBeenCalled();
        expect(renders() - before).toBe(0);
    });

    it('refreshes cached layer uniforms when the style changes', async () => {
        const { map } = await idleOnDemandMap();
        const dirty = map.layerManager.layers.map(layer => vi.spyOn(layer, 'makeLayerRenderInfoDirty'));

        map.style.setHighlightColor('#123456');

        for (const mark of dirty) {
            expect(mark).toHaveBeenCalledOnce();
        }
        frames.run(3);
        expect(frames.pending).toBe(0);
    });

    it('requires an explicit dirty mark after direct render-state mutation', async () => {
        const { map } = await idleOnDemandMap();
        const layer = map.layerManager.searchByLayerId('parks')!;
        const before = renders();

        layer.layerRenderInfo.opacity = 0.25;
        frames.run(3);
        expect(renders() - before).toBe(0);

        layer.makeLayerRenderInfoDirty();
        map.requestRender();
        frames.run(3);
        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);
    });

    it('redraws point and line size updates without reloading geometry', async () => {
        vi.spyOn(SpriteLayer.prototype, 'createPipeline').mockImplementation(() => undefined);
        vi.spyOn(PolylineLayer.prototype, 'createPipeline').mockImplementation(() => undefined);
        const { map } = await idleOnDemandMap();
        map.loadCollection('points', { collection: {
            type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
                geometry: { type: 'Point', coordinates: [0, 0] } }],
        }, type: 'points' });
        map.loadCollection('lines', { collection: {
            type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
                geometry: { type: 'LineString', coordinates: [[0, 0], [10, 10]] } }],
        }, type: 'polylines' });
        frames.run(3);
        const reloadPoints = vi.spyOn(SpriteLayer.prototype, 'loadLayerData');
        const reloadLines = vi.spyOn(PolylineLayer.prototype, 'loadLayerData');
        const before = renders();

        map.updateRenderInfo('points', { renderInfo: { pointSize: 120 } });
        map.updateRenderInfo('lines', { renderInfo: { polylinesWidth: 24 } });
        frames.run(3);

        expect(renders() - before).toBe(1);
        expect(reloadPoints).not.toHaveBeenCalled();
        expect(reloadLines).not.toHaveBeenCalled();
        expect(frames.pending).toBe(0);
    });

    it('renders a burst of changes made in one frame once', async () => {
        const { map, canvas } = await idleOnDemandMap();
        const before = renders();

        canvas.fire('wheel', { deltaY: -120, clientX: 200, clientY: 150 });
        drag(canvas, false);
        windowTarget.fire('resize');
        map.updateRenderInfo('parks', { opacity: 0.5 });
        map.setSelection('parks', [map.getFeatureIds('parks')[0]]);
        map.style.setPredefinedStyle('osm');
        map.loadCollection('water', { collection: square, type: 'water' });
        frames.run(3);

        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);
    });

    it('renders nothing for pointer, click and key input that changes nothing', async () => {
        const { canvas } = await idleOnDemandMap();
        const otherCanvas = new FakeTarget();
        const before = renders();

        pointer('pointermove', canvas, { clientX: 120, clientY: 80 });
        pointer('pointermove', canvas, { clientX: 160, clientY: 90 });
        // The map listens on the document, so it also sees drags over other elements.
        pointer('pointerdown', otherCanvas, { buttons: 1, clientX: 30, clientY: 40 });
        pointer('pointermove', otherCanvas, { buttons: 1, clientX: 60, clientY: 40 });
        pointer('pointerup', otherCanvas, { clientX: 60, clientY: 40 });
        // A click without movement, and a double click while no layer is pick-enabled.
        pointer('pointerdown', canvas, { buttons: 1, clientX: 50, clientY: 50 });
        pointer('pointerup', canvas, { clientX: 50, clientY: 50 });
        canvas.fire('dblclick', { clientX: 50, clientY: 50 });
        canvas.fire('keyup', { key: 'x' });
        frames.run(3);

        expect(renders() - before).toBe(0);
        expect(frames.pending).toBe(0);
    });

    it('renders the picking frame of a double click, then once more for the highlight it changed', async () => {
        const { map, canvas } = await idleOnDemandMap();
        map.updateRenderInfo('parks', { isClick: true });
        frames.run(3);
        const picked = vi.fn();
        map.events.on(MapEvent.CLICK, picked);
        const before = renders();

        canvas.fire('dblclick', { clientX: 50, clientY: 50 });
        frames.run(3);
        expect(renders() - before).toBe(1);

        // The picking readback lands after the frame and toggles the highlight of feature 0.
        await flushPromises();
        frames.run(3);

        expect(picked).toHaveBeenCalledWith({ kind: 'feature', selection: [map.getFeatureIds('parks')[0]], layerId: 'parks', hit: map.getFeatureIds('parks')[0] });
        expect(renders() - before).toBe(2);
        expect(frames.pending).toBe(0);
    });

    it('reports the hit separately from the toggled selection for both picking gestures', async () => {
        const { map, canvas } = await createMap('both');
        map.updateRenderInfo('parks', { isClick: true });
        map.draw();
        frames.run(3);
        const picked = vi.fn();
        map.events.on(MapEvent.CLICK, picked);

        pointer('pointerdown', canvas, { buttons: 1, clientX: 50, clientY: 50 });
        pointer('pointerup', canvas, { clientX: 50, clientY: 50 });
        frames.run(3);
        await flushPromises();
        expect(picked).toHaveBeenLastCalledWith({ kind: 'feature', selection: [map.getFeatureIds('parks')[0]], layerId: 'parks', hit: map.getFeatureIds('parks')[0], gesture: 'click' });

        canvas.fire('dblclick', { clientX: 50, clientY: 50 });
        frames.run(3);
        await flushPromises();
        expect(picked).toHaveBeenLastCalledWith({ kind: 'feature', selection: [], layerId: 'parks', hit: map.getFeatureIds('parks')[0], gesture: 'double-click' });
    });

    it('hovers a different layer without mutating click selection or exposing pointer positions', async () => {
        const { map, canvas } = await idleOnDemandMap();
        const water = { ...square, features: [{ ...square.features[0], autkId: 704 }] };
        map.loadCollection('water', { collection: water, type: 'water' });
        map.updateRenderInfo('parks', { isClick: true });
        map.setSelection('parks', [map.getFeatureIds('parks')[0]]);
        const clicked = vi.fn();
        const hovered = vi.fn();
        const tooltip = vi.fn(() => null);
        map.events.on(MapEvent.CLICK, clicked);
        map.events.on(MapEvent.HOVER, hovered);
        map.setTooltip('water', tooltip);
        pointer('pointermove', canvas, { clientX: 150, clientY: 120, pointerType: 'mouse' });
        frames.run(3);
        await flushPromises();
        expect(tooltip).not.toHaveBeenCalled();
        expect(hovered).not.toHaveBeenCalled();

        map.updateRenderInfo('water', { isHover: true });
        pointer('pointermove', canvas, { clientX: 150, clientY: 120, pointerType: 'mouse' });
        frames.run(3);
        await flushPromises();
        expect(hovered).toHaveBeenCalledExactlyOnceWith({ kind: 'feature', layerId: 'water', selection: [704], source: 'pointer' });
        expect(tooltip).toHaveBeenCalledExactlyOnceWith(704);
        expect(clicked).not.toHaveBeenCalled();
        expect(map.activeClickLayer?.layerInfo.id).toBe('parks');
        expect(map.activeClickLayer).toMatchObject({ highlightedIds: [0] });

        const press = { buttons: 1, clientX: 150, clientY: 120, pointerType: 'mouse' };
        pointer('pointerdown', canvas, press);
        pointer('pointermove', canvas, press);
        pointer('pointerup', canvas, { ...press, buttons: 0 });
        expect(hovered).toHaveBeenCalledTimes(1);
        expect(clicked).not.toHaveBeenCalled();

        map.setTooltip('water', null);
        expect(map.activeHoverLayer?.layerInfo.id).toBe('water');
        canvas.fire('pointerleave');
        expect(hovered).toHaveBeenLastCalledWith({ kind: 'feature', layerId: 'water', selection: [], source: 'pointer' });
        expect(map.activeClickLayer).toMatchObject({ highlightedIds: [0] });

        // The readback is still in flight when the hovered layer is hidden.
        pointer('pointermove', canvas, { clientX: 150, clientY: 120, pointerType: 'mouse' });
        frames.run(3);
        hovered.mockClear();
        map.updateRenderInfo('water', { isSkip: true });
        await flushPromises();
        expect(hovered).not.toHaveBeenCalled();
        expect(map.activeClickLayer).toMatchObject({ highlightedIds: [0] });
    });

    it('renders every step of a CameraMotion animation and stops once it settles', async () => {
        const { map } = await idleOnDemandMap();
        vi.spyOn(performance, 'now').mockImplementation(() => frames.now);
        const before = renders();

        let settled = false;
        void new CameraMotion().zoomOut(2, 0.1).play(map.camera).then(() => {
            settled = true;
        });
        for (let frame = 0; frame < 30 && !settled; frame++) {
            await flushPromises();
            frames.run();
        }
        await flushPromises();
        frames.run(3);

        // 100 ms of motion in 20 ms frames is five camera steps, each drawn once, the last where the camera stopped.
        expect(settled).toBe(true);
        expect(renders() - before).toBe(5);
        expect(renderedEyes[renderedEyes.length - 1]).toEqual(map.camera.getEye());
        expect(frames.pending).toBe(0);
    });

    it('switches a map that is drawing continuously to on-demand rendering and back', async () => {
        const { map, canvas } = await createMap();
        map.draw({ onDemand: false });
        let before = renders();
        frames.run(3);
        expect(renders() - before).toBe(3);

        map.draw({ onDemand: true });
        before = renders();
        frames.run(5);
        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);

        canvas.fire('wheel', { deltaY: -120, clientX: 200, clientY: 150 });
        frames.run(3);
        expect(renders() - before).toBe(2);
        expect(frames.pending).toBe(0);

        map.draw({ onDemand: false });
        before = renders();
        frames.run(3);
        expect(renders() - before).toBe(3);
    });

    it('switches to on-demand rendering before the continuous loop drew its first frame', async () => {
        const { map } = await createMap();
        const before = renders();

        map.draw({ onDemand: false });
        map.draw({ onDemand: true });
        frames.run(5);

        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);
    });

    it('coalesces pick-only frames and keeps a pending visible redraw', async () => {
        const { map } = await idleOnDemandMap();
        flatFrames.mockClear();
        const before = map.renderStats.frameCount;
        map.requestPickingFrame();
        map.requestPickingFrame();
        frames.run();
        expect(flatFrames.mock.calls).toEqual([[true]]);
        expect(map.renderStats.frameCount).toBe(before);

        map.requestPickingFrame();
        map.requestRender();
        frames.run();
        expect(flatFrames.mock.calls).toEqual([[true], [false]]);
        expect(map.renderStats.frameCount).toBe(before + 1);
    });

    it('requestRender() schedules one frame however often it is called, and only in on-demand mode', async () => {
        const { map } = await createMap();
        let before = renders();

        map.requestRender();
        frames.run(3);
        expect(renders() - before).toBe(0);

        map.draw({ onDemand: true });
        frames.run(3);
        before = renders();
        map.requestRender();
        map.requestRender();
        map.requestRender();
        frames.run(3);
        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);

        map.draw({ onDemand: false });
        frames.run(1);
        before = renders();
        map.requestRender();
        expect(frames.pending).toBe(1);
        frames.run(1);
        expect(renders() - before).toBe(1);

        map.destroy();
        map.requestRender();
        frames.run(3);
        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);
    });
});

describe('render statistics', () => {
    it('counts the frames that are rendered, measures their CPU time, and stops counting when the map is idle', async () => {
        // The fake clock is installed before the setup frames render, so every timestamp shares one clock.
        vi.spyOn(performance, 'now').mockImplementation(() => frames.now);
        const { map } = await idleOnDemandMap();
        flatFrames.mockImplementation(() => { frames.now += 3; }); // each frame now costs 3 ms of CPU; setup frames cost 0

        const first = map.renderStats.frameCount;
        frames.run(10); // idle: nothing asks for a frame
        expect(map.renderStats.frameCount).toBe(first);

        for (let i = 0; i < 4; i++) {
            map.requestRender();
            frames.run(1);
        }
        const busy = map.renderStats;
        expect(busy.frameCount).toBe(first + 4);
        expect(busy.lastFrameCpuMs).toBeCloseTo(3, 6);
        expect(busy.averageFrameCpuMs).toBeGreaterThan(0); // the average also holds the free setup frames
        expect(busy.averageFrameCpuMs).toBeLessThan(3);
        expect(busy.framesPerSecond).toBeGreaterThan(0);

        frames.run(100); // two seconds of nothing
        const idle = map.renderStats;
        expect(idle.frameCount).toBe(busy.frameCount); // a stalled count is how a page sees an idle map
        expect(idle.framesPerSecond).toBe(0); // and the rate does not keep its last value
        expect(frames.pending).toBe(0);
    });

    it('reading the statistics does not ask for a frame', async () => {
        const { map } = await idleOnDemandMap();
        const before = renders();
        for (let i = 0; i < 20; i++) void map.renderStats;
        frames.run(3);
        expect(renders() - before).toBe(0);
        expect(frames.pending).toBe(0);
    });

    it('does not count a frame that failed', async () => {
        const { map } = await idleOnDemandMap();
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const before = map.renderStats.frameCount;
        flatFrames.mockImplementationOnce(() => { throw new Error('device lost'); });
        map.requestRender();
        frames.run(2);
        expect(map.renderStats.frameCount).toBe(before);
        map.requestRender();
        frames.run(2);
        expect(map.renderStats.frameCount).toBe(before + 1);
    });
});

describe('continuous rendering and teardown', () => {
    it('updates the drawable size and camera aspect together after a layout change', async () => {
        const { map, canvas } = await createMap();
        const before = map.camera.getProjectionMatrix()[0];
        const pose = map.camera.saveState();

        canvas.offsetWidth /= 2;
        map.resize();

        expect(canvas.width).toBe(canvas.offsetWidth);
        expect(map.camera.getProjectionMatrix()[0]).toBeCloseTo(before * 2);
        expect(map.camera.saveState()).toEqual(pose);

        canvas.offsetWidth *= 2;
        map.resize();
        expect(canvas.width).toBe(canvas.offsetWidth);
        expect(map.camera.getProjectionMatrix()[0]).toBeCloseTo(before);
        map.destroy();
    });

    it('adds linked branding even without map controls, tracks resize and cleans up on destroy', async () => {
        const canvas = new FakeCanvas();
        const parent = { appendChild: vi.fn() };
        Object.assign(canvas, { parentElement: parent });
        const makeElement = () => ({ style: {}, className: '', textContent: '', href: '', children: [] as any[],
            appendChild(child: any) { this.children.push(child); }, remove: vi.fn() });
        const branding = makeElement();
        Object.assign(documentTarget, { createElement: vi.fn().mockReturnValueOnce(branding).mockImplementation(makeElement),
            createTextNode: (text: string) => ({ textContent: text }) });
        const observe = vi.fn();
        const disconnect = vi.fn();
        const resizeCallbacks: Array<() => void> = [];
        const resizeCanvas = () => resizeCallbacks.forEach(callback => callback());
        vi.stubGlobal('ResizeObserver', class {
            constructor(callback: () => void) { resizeCallbacks.push(callback); }
            observe = observe;
            disconnect = disconnect;
        });
        const map = new AutkMap(canvas as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        map.ui.buildBranding();

        expect(parent.appendChild).toHaveBeenCalledOnce();
        const strip = branding.children[0];
        const link = strip.children[0];
        expect(link.textContent).toBe('Made with Autark');
        expect(link.href).toBe('https://www.autarkjs.org');
        expect(link.target).toBe('_blank');
        expect(link.rel).toBe('noopener noreferrer');
        expect(strip.style).toMatchObject({ left: '10px', bottom: '10px' });
        expect(branding.style).toMatchObject({ pointerEvents: 'none', width: '400px', height: '300px' });
        expect(observe).toHaveBeenCalledWith(canvas);
        canvas.offsetWidth = 200;
        canvas.offsetTop = 30;
        resizeCanvas();
        expect(canvas.width).toBe(200);
        expect(branding.style).toMatchObject({ width: '200px', top: '30px' });
        canvas.offsetHeight = 0;
        resizeCanvas();
        expect(branding.style).toMatchObject({ display: 'none' });

        map.draw();
        frames.run(3);
        expect(frames.pending).toBe(0);
        map.destroy();
        expect(branding.remove).toHaveBeenCalledOnce();
        expect(disconnect).toHaveBeenCalledTimes(2);
    });

    it('uses continuous rendering when fps is provided as an option', async () => {
        const { map } = await createMap();
        const before = renders();
        map.draw({ fps: 30 });
        frames.run(4);
        expect(renders() - before).toBe(2);
        expect(frames.pending).toBe(1);
    });

    it('detaches layer and style listeners on destroy', async () => {
        const { map } = await idleOnDemandMap();
        const layer = map.layerManager.searchByLayerId('parks')!;
        map.destroy();
        const request = vi.spyOn(map, 'requestRender');

        layer.makeLayerDataDirty();
        map.style.setPredefinedStyle('light');

        expect(request).not.toHaveBeenCalled();
        expect(frames.pending).toBe(0);
    });

    it('releases its renderer\'s shared SSAO textures on destroy', async () => {
        const release = vi.spyOn(PipelineBuildingSSAO, 'releaseSharedState');
        const { map } = await idleOnDemandMap();
        const renderer = (map as unknown as { _renderer: Renderer })._renderer;

        map.destroy();

        expect(release).toHaveBeenCalledTimes(1);
        expect(release).toHaveBeenCalledWith(renderer);
    });
    it('keeps drawing continuously with explicit options and draw(fps)', async () => {
        const { map, canvas } = await createMap();
        let before = renders();

        map.draw({ onDemand: false });
        frames.run(4);
        expect(renders() - before).toBe(4);

        canvas.fire('wheel', { deltaY: -120, clientX: 200, clientY: 150 });
        map.updateRenderInfo('parks', { opacity: 0.5 });
        expect(frames.pending).toBe(1);
        frames.run(1);
        expect(renders() - before).toBe(5);

        // 30 fps with frames 20 ms apart draws every other frame.
        map.draw(30);
        before = renders();
        frames.run(4);
        expect(renders() - before).toBe(2);
    });

    it('renders nothing after init until draw is called', async () => {
        const { map, canvas } = await createMap();
        const before = renders();

        canvas.fire('wheel', { deltaY: -120, clientX: 200, clientY: 150 });
        map.updateRenderInfo('parks', { opacity: 0.5 });
        map.style.setPredefinedStyle('light');
        frames.run(3);

        expect(renders() - before).toBe(0);
        expect(frames.pending).toBe(0);
    });

    it.each([
        ['continuously', (map: AutkMap) => map.draw({ onDemand: false })],
        ['on demand', (map: AutkMap) => map.draw({ onDemand: true })],
    ])('never renders a destroyed map that was drawing %s', async (_mode, draw) => {
        const { map, canvas } = await createMap();
        draw(map);
        frames.run(2);
        canvas.fire('wheel', { deltaY: -120, clientX: 200, clientY: 150 });
        const before = renders();

        map.destroy();
        frames.run(3);
        map.camera.zoom(-1, 0.5, 0.5);
        expect(() => map.updateRenderInfo('parks', { opacity: 0.2 })).toThrow(/Layer "parks" not found/);
        frames.run(3);

        expect(renders() - before).toBe(0);
        expect(frames.pending).toBe(0);
    });

    it('ignores a picking result that lands after destroy', async () => {
        const { map, canvas } = await idleOnDemandMap();
        map.updateRenderInfo('parks', { isClick: true });
        frames.run(3);
        canvas.fire('dblclick', { clientX: 50, clientY: 50 });
        frames.run(1);
        const before = renders();

        map.destroy();
        await flushPromises();
        frames.run(3);

        expect(renders() - before).toBe(0);
        expect(frames.pending).toBe(0);
    });
});

describe('terrain tiles', () => {
    it.each([NaN, Infinity, -1, 63, 4097, 128.5])('rejects an invalid overlay size before creating terrain: %s', async overlaySize => {
        const { map } = await createMap();
        expect(() => map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium, overlaySize })).toThrow(/overlaySize/);
        expect(terrainPaths).toHaveLength(0);
        expect(map.getTerrainTileStats()).toBeNull();
    });
    /** Tile requests that never answer, and stop when aborted: nothing reaches the network. */
    function stubTileNetwork(): Array<{ url: string; signal: AbortSignal }> {
        const requests: Array<{ url: string; signal: AbortSignal }> = [];
        vi.stubGlobal('fetch', (url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => {
            requests.push({ url, signal: init.signal });
            init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }));
        return requests;
    }

    it('needs the map origin, which the first data layer defines', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        expect(() => map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium })).toThrow(/origin/);
    });

    it('rejects an invalid source before creating anything', async () => {
        const { map } = await createMap();
        expect(() => map.loadTerrain({ source: { ...TERRAIN_TILE_SOURCES.awsTerrarium, encoding: 'rgb' } as never })).toThrow(/encoding/);
        expect(terrainPaths).toHaveLength(0);
        expect(map.getTerrainTileStats()).toBeNull();
    });

    it('drives the terrain path with a streaming height source, requests coarse tiles first, and credits the source', async () => {
        const requests = stubTileNetwork();
        const credits = vi.spyOn(AutkMapUi.prototype, 'setAttribution');
        const { map } = await idleOnDemandMap();

        map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium, windowSize: 64 });
        expect(terrainPaths).toHaveLength(1);
        const heights = terrainPaths[0].args[5] as Parameters<typeof isStreamingHeightSource>[0];
        expect(isStreamingHeightSource(heights)).toBe(true);
        expect(heights.levels).toHaveLength(6);

        expect(requests.length).toBeGreaterThan(0);
        expect(requests[0]!.url).toMatch(/terrarium\/8\//);
        const stats = map.getTerrainTileStats();
        expect(stats).toMatchObject({ levels: 6, windowSize: 64, readyTiles: 0 });
        expect(stats!.zooms).toEqual([14, 13, 12, 11, 10, 9]);
        expect(credits.mock.calls.at(-1)![0].some((credit) => (typeof credit === 'string' ? credit : credit.text).includes('Mapzen'))).toBe(true);

        (heights as unknown as { destroy(): void }).destroy();
        expect(requests.every((request) => request.signal.aborted)).toBe(true);
    });

    it('renders once more when a tile arrives, through the map', async () => {
        stubTileNetwork();
        const { map } = await idleOnDemandMap();
        map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium, windowSize: 64 });
        frames.run(3);
        const requestFrame = (terrainPaths[0].args[6] as () => void);
        expect(requestFrame).toBeTypeOf('function');
        const before = renders();
        requestFrame();
        frames.run(3);
        expect(renders() - before).toBe(1);
        (terrainPaths[0].args[5] as any).destroy();
    });

    it('forgets the streamed terrain and its credit when terrain mode is disabled or replaced', async () => {
        stubTileNetwork();
        const credits = vi.spyOn(AutkMapUi.prototype, 'setAttribution');
        const { map } = await idleOnDemandMap();

        map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium, windowSize: 64 });
        const first = terrainPaths[0].args[5] as any;
        expect(map.getTerrainTileStats()).not.toBeNull();

        map.loadTerrain({ source: { collection: raster([10, 20, 30, 40]), property: 'band' } });
        expect(terrainPaths[0].destroy).toHaveBeenCalledOnce();
        expect(map.getTerrainTileStats()).toBeNull();
        expect(credits.mock.calls.at(-1)![0]).toEqual([]);

        map.removeTerrain();
        expect(map.getTerrainTileStats()).toBeNull();
        first.destroy();
    });
});

describe('unified terrain loading', () => {
    const source = TERRAIN_TILE_SOURCES.awsTerrarium;
    const imagery = { urlTemplate: 'https://tiles.example/{z}/{x}/{y}.png', attribution: 'Example' };
    const center = { latitude: -22.96, longitude: -43.2075 };

    beforeEach(() => {
        vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }));
        vi.spyOn(TileLayer.prototype, 'createPipeline').mockImplementation(() => {});
    });

    it('reuses a vector map origin, camera, and CRS without center or zoom', async () => {
        const { map } = await createMap();
        map.camera.pitch(-0.4);
        const origin = [...map.layerManager.origin], eye = [...map.camera.getEye()], target = [...map.camera.getLookAt()];
        map.loadTerrain({ source, windowSize: 16 });
        map.loadTiles('imagery', { source: imagery });
        expect(map.layerManager.origin).toEqual(origin);
        expect(map.camera.getEye()).toEqual(eye);
        expect(map.camera.getLookAt()).toEqual(target);
        expect(map.workspaceCrs).toBe('EPSG:3395');
        expect(terrainPaths[0].args[8]).toBe(false);
        map.removeTerrain();
        expect(map.layerManager.searchByLayerId('imagery')).toBeInstanceOf(TileLayer);
        expect(map.layerManager.searchByLayerId('parks')).not.toBeNull();
        expect(map.camera.getEye()).toEqual(eye);
        map.destroy();
    });

    it('initializes terrain without imagery and later reuses its context for imagery', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        expect(() => map.loadTerrain({ source })).toThrow(/origin|center/);
        map.setView({ center, zoom: 14 });
        map.loadTerrain({ source, windowSize: 16 });
        expect(map.layerManager.layers).toHaveLength(0);
        expect(map.layerManager.hasOrigin).toBe(true);
        const origin = [...map.layerManager.origin], eye = [...map.camera.getEye()];
        map.loadTiles('imagery', { source: imagery });
        expect(map.layerManager.origin).toEqual(origin);
        expect(map.camera.getEye()).toEqual(eye);
        map.destroy();
    });

    it('uses the constructor workspace CRS for vectors, terrain, and tiles', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false, crs: 'EPSG:3857' });
        await map.init();
        map.loadCollection('parks', { collection: square, type: 'parks' });
        map.loadTerrain({ source, windowSize: 16 });
        map.loadTiles('imagery', { source: imagery });
        expect(map.workspaceCrs).toBe('EPSG:3857');
        expect(terrainPaths).toHaveLength(1);
        expect(map.layerManager.searchByLayerId('imagery')).toBeInstanceOf(TileLayer);
        map.destroy();
    });

    it('uses the default workspace CRS when the constructor gives none', async () => {
        const { map } = await createMap();
        map.loadTiles('imagery', { source: imagery });
        expect(map.workspaceCrs).toBe(DEFAULT_WORKSPACE_CRS);
        map.loadTerrain({ source, windowSize: 16 });
        expect(map.getTerrainTileStats()).not.toBeNull();
        expect(map.layerManager.searchByLayerId('imagery')).toBeInstanceOf(TileLayer);
        map.destroy();
    });

    it.each(['EPSG:3395', 'EPSG:3857'] as const)('sets a geographic view before data in %s and preserves its origin', async crs => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false, crs });
        await map.init();
        map.setView({ center, zoom: 14 });
        const origin = [...map.layerManager.origin];
        expect(origin).toEqual(lonLatToCrs(crs, center.longitude, center.latitude));
        expect([...map.camera.getLookAt()]).toEqual([0, 0, 0]);
        const distance = map.camera.getEye()[2];
        map.loadCollection('parks', { collection: square, type: 'parks' });
        map.loadTiles('imagery', { source: imagery });
        map.loadTerrain({ source, windowSize: 16 });
        expect(map.layerManager.origin).toEqual(origin);
        expect(map.camera.getEye()[2]).toBe(distance);
        const next = { latitude: -22.95, longitude: -43.2 };
        map.setView({ center: next, zoom: 15 });
        const [x, y] = lonLatToCrs(crs, next.longitude, next.latitude);
        expect(map.layerManager.origin).toEqual(origin);
        expect(map.camera.getLookAt()[0]).toBeCloseTo(x - origin[0], 3);
        expect(map.camera.getLookAt()[1]).toBeCloseTo(y - origin[1], 3);
        expect(map.camera.getEye()[2]).toBeCloseTo(distance / 2, 3);
        map.destroy();
    });

    it('sets or preserves the projection during geographic navigation', async () => {
        const { map } = await createMap();
        map.setView({ center, zoom: 14 });
        expect(map.camera.getProjection()).toBe('perspective');

        map.setView({ center, zoom: 14, projection: 'orthographic' });
        const origin = [...map.layerManager.origin];
        map.setView({ center, zoom: 15 });
        map.camera.update();
        expect(map.camera.getProjection()).toBe('orthographic');
        expect(map.camera.getProjectionMatrix()[15]).toBe(1);
        expect(map.layerManager.origin).toEqual(origin);

        map.setView({ center, zoom: 15, projection: 'perspective' });
        expect(map.camera.getProjection()).toBe('perspective');
        expect(map.camera.getProjectionMatrix()[15]).toBe(0);
        map.destroy();
    });

    it('uses a UTM workspace for setView, mixed-CRS collections, imagery, and terrain', async () => {
        vi.spyOn(SpriteLayer.prototype, 'createPipeline').mockImplementation(() => {});
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false, crs: 'EPSG:32618' });
        await map.init();
        const center = { latitude: 40.7, longitude: -74 };
        map.setView({ center, zoom: 14 });
        const expected = reprojectPosition([-74, 40.7], 'EPSG:4326', 'EPSG:32618');
        expect(map.layerManager.origin).toEqual(expected);
        const eye = [...map.camera.getEye()];
        const mercator = reprojectPosition([-74, 40.7], 'EPSG:4326', 'EPSG:3857');
        map.loadCollection('projected', { sourceCrs: 'EPSG:3857', type: 'points', collection: {
            type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: mercator } }],
        } });
        map.loadTiles('imagery', { source: imagery });
        map.loadTerrain({ source, windowSize: 16, levels: 2 });
        expect(map.workspaceCrs).toBe('EPSG:32618');
        expect(map.camera.getEye()).toEqual(eye);
        expect(map.getTerrainTileStats()).not.toBeNull();
        const points = map.layerManager.searchByLayerId('projected') as SpriteLayer;
        expect(points.pointInstances[0]).toBeCloseTo(0, 3);
        expect(points.pointInstances[1]).toBeCloseTo(0, 3);
        map.destroy();
    });

    it('setView preserves a data-derived origin and requests an on-demand render', async () => {
        const { map } = await idleOnDemandMap();
        const origin = [...map.layerManager.origin];
        const before = renders();
        map.setView({ center, zoom: 13 });
        expect(map.layerManager.origin).toEqual(origin);
        frames.run(2);
        expect(renders()).toBeGreaterThan(before);
        map.destroy();
    });

    it('rejects invalid views before establishing an origin or moving the camera', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        const eye = [...map.camera.getEye()];
        expect(() => map.setView({ center, zoom: NaN })).toThrow(/zoom/);
        expect(() => map.setView({ center: { latitude: 91, longitude: 0 } })).toThrow(/center/);
        expect(map.layerManager.hasOrigin).toBe(false);
        expect([...map.camera.getEye()]).toEqual(eye);
        map.destroy();
    });

    it('reprojects vector coordinates before establishing the origin and only enriches the input ID', async () => {
        vi.spyOn(SpriteLayer.prototype, 'createPipeline').mockImplementation(() => {});
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [{ type: 'Feature',
            properties: { value: 5 }, geometry: { type: 'Point', coordinates: [-74, 40.7, 15] } }] };
        const original = structuredClone(collection);
        map.loadCollection('geographic', { collection, sourceCrs: 'EPSG:4326', type: 'points' });
        const [x, y] = lonLatToCrs('EPSG:3395', -74, 40.7);
        expect(map.layerManager.origin[0]).toBeCloseTo(x, 6);
        expect(map.layerManager.origin[1]).toBeCloseTo(y, 6);
        expect(map.workspaceCrs).toBe(DEFAULT_WORKSPACE_CRS);
        expect(collection.features[0]).toEqual({ ...original.features[0], autkId: map.getFeatureIds('geographic')[0] });
        // Omitted sourceCrs must not interpret these already-projected coordinates as degrees.
        map.loadCollection('projected', { collection: { ...collection, features: [{ ...collection.features[0],
            geometry: { type: 'Point', coordinates: [x, y, 15] } }] }, type: 'points' });
        const utm = reprojectPosition([-74, 40.7, 15], 'EPSG:4326', 'EPSG:32618');
        map.loadCollection('utm', { collection: { ...collection, features: [{ ...collection.features[0],
            geometry: { type: 'Point', coordinates: utm } }] }, sourceCrs: 'EPSG:32618', type: 'points' });
        expect(map.layerManager.layers).toHaveLength(3);
        for (const layer of map.layerManager.layers as SpriteLayer[]) {
            expect(layer.pointInstances[0]).toBeCloseTo(0, 3);
            expect(layer.pointInstances[1]).toBeCloseTo(0, 3);
        }
        map.destroy();
    });

    it('rejects unsupported source CRSs and raster reprojection before mutating map state', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        expect(() => map.loadCollection('wrong', { collection: square, sourceCrs: 'EPSG:NOT_REGISTERED' })).toThrow(/Unsupported CRS/);
        expect(() => map.loadCollection('raster', { collection: raster([1, 2, 3, 4]), type: 'raster',
            property: 'band', sourceCrs: 'EPSG:4326' })).toThrow(/Raster collections/);
        expect(map.layerManager.hasOrigin).toBe(false);
        expect(map.layerManager.layers).toHaveLength(0);
        map.destroy();
    });

    it('validates fixed terrain without modifying database data and exposes shared diagnostics', async () => {
        const { map } = await createMap();
        const data = new Array(81).fill(-430); data[40] = -3000;
        const collection: FeatureCollection<Geometry | null> = { type: 'FeatureCollection', bbox: [0, 0, 100, 100],
            features: [{ type: 'Feature', geometry: null, properties: { rasterResX: 9, rasterResY: 9, band: data } }] };
        map.loadTerrain({ source: { collection, property: 'band' } });
        expect((terrainPaths.at(-1)!.args[5] as StaticHeightSource).heightfield.data[40]).toBe(-430);
        expect(data[40]).toBe(-3000);
        expect(map.getTerrainValidationStats()).toMatchObject({ rejected: 1, corrected: 1 });
        const count = terrainPaths.length;
        expect(() => map.loadTerrain({ source: { collection, property: 'band' }, validation: { minDeviation: NaN } })).toThrow(/finite and positive/);
        expect(terrainPaths).toHaveLength(count);
        map.loadTerrain({ source: { collection, property: 'band' }, validation: false });
        expect((terrainPaths.at(-1)!.args[5] as StaticHeightSource).heightfield.data[40]).toBe(-3000);
        expect(map.getTerrainValidationStats()).toBeNull();
        map.removeTerrain();
        expect(map.getTerrainValidationStats()).toBeNull();
        map.destroy();
    });

    it('loads raster terrain through the same lifecycle and preserves active terrain on invalid input', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        expect(() => map.setView({ center, zoom: NaN })).toThrow(/zoom/);
        expect(map.layerManager.hasOrigin).toBe(false);
        map.loadTerrain({ source: { collection: raster([10, 20, 30, 40]), property: 'band' }, verticalScale: 2 });
        expect((terrainPaths[0].args[5] as StaticHeightSource).heightfield.data[0]).toBe(20);
        expect(map.layerManager.origin).toEqual([50, 50]);
        expect(map.layerManager.layers).toHaveLength(0);
        expect(map.getTerrainTileStats()).toBeNull();
        const path = terrainPaths[0];
        expect(() => map.loadTerrain({ source: { collection: raster([]), property: 'missing' } })).toThrow();
        expect(terrainPaths).toEqual([path]);
        expect((path as any).destroy).not.toHaveBeenCalled();
        map.removeTerrain();
        expect((path as any).destroy).toHaveBeenCalledOnce();
        map.destroy();
    });
});

describe('terrain mode on demand', () => {
    it('renders once when terrain mode is enabled, its debug options or overlay bounds change, and it is disabled', async () => {
        const { map, canvas } = await idleOnDemandMap();
        let before = renders();

        map.loadTerrain({ source: { collection: raster([10, 20, 30, 40]), property: 'band' } });
        frames.run(3);
        expect(renders() - before).toBe(1);
        expect(terrainPaths[0].renderFrame).toHaveBeenCalledOnce();

        const terrainChanges = [
            () => map.updateTerrainDebug({ showMesh: true }),
            () => canvas.fire('keyup', { key: 'b' }),
            () => map.removeTerrain(),
        ];
        for (const change of terrainChanges) {
            before = renders();
            change();
            frames.run(3);
            expect(renders() - before).toBe(1);
        }
        expect(frames.pending).toBe(0);
    });

    it('gives the terrain path a way to request a frame for GPU work that lands after a frame', async () => {
        const { map } = await idleOnDemandMap();
        map.loadTerrain({ source: { collection: raster([10, 20, 30, 40]), property: 'band' } });
        frames.run(3);
        const requestFrame = terrainPaths[0].args.find((arg) => typeof arg === 'function') as (() => void) | undefined;
        expect(requestFrame).toBeTypeOf('function');
        const before = renders();

        requestFrame?.();
        requestFrame?.();
        frames.run(3);

        expect(renders() - before).toBe(1);
        expect(frames.pending).toBe(0);
    });

    it('reports new visible terrain bounds after a readback only when they changed', async () => {
        vi.stubGlobal('GPUMapMode', { READ: 1 });
        const readbacks = [[0, 0, 10, 10], [0, 0, 10, 10], [5, 0, 20, 10]];
        let next = 0;
        const terrain = Object.assign(Object.create(TerrainRenderer.prototype), {
            boundsReadbackPending: false,
            boundsReadbackInFlight: false,
            latestReducedBounds: null,
            reduceReadback: {
                mapAsync: () => Promise.resolve(),
                getMappedRange: () => new Float32Array(readbacks[next++]).buffer,
                unmap: () => undefined,
            },
        }) as TerrainRenderer;
        const boundsChanged = vi.fn();

        for (const expectedCalls of [1, 1, 2]) {
            // Each terrain frame queues one copy of the reduced bounds; resolving maps it.
            (terrain as any).boundsReadbackPending = true;
            terrain.resolveVisibleBoundsReadback(boundsChanged);
            await flushPromises();
            expect(boundsChanged).toHaveBeenCalledTimes(expectedCalls);
        }
        expect(terrain.visibleBounds).toEqual([5, 0, 20, 10]);
    });

    it('asks for one more frame when a frame drew while a terrain readback was in flight, even if the bounds stay the same', async () => {
        vi.stubGlobal('GPUMapMode', { READ: 1 });
        let land: () => void = () => undefined;
        const terrain = Object.assign(Object.create(TerrainRenderer.prototype), {
            boundsReadbackPending: false,
            boundsReadbackInFlight: false,
            latestReducedBounds: [0, 0, 10, 10],
            reduceReadback: {
                mapAsync: () => new Promise<void>((resolve) => {
                    land = resolve;
                }),
                getMappedRange: () => new Float32Array([0, 0, 10, 10]).buffer,
                unmap: () => undefined,
            },
        }) as TerrainRenderer;
        const requestFrame = vi.fn();

        // Frame 1 queues a readback; frame 2 draws a new view before it lands, so its own copy is skipped.
        (terrain as any).boundsReadbackPending = true;
        terrain.resolveVisibleBoundsReadback(requestFrame);
        terrain.resolveVisibleBoundsReadback(requestFrame);
        land();
        await flushPromises();
        expect(requestFrame).toHaveBeenCalledOnce();

        // The frame it asked for reads back its own view; the same bounds again need nothing more.
        (terrain as any).boundsReadbackPending = true;
        terrain.resolveVisibleBoundsReadback(requestFrame);
        land();
        await flushPromises();
        expect(requestFrame).toHaveBeenCalledOnce();
    });
});


describe('transactional tile integration', () => {
    const source = { urlTemplate: 'https://tiles.example/{z}/{x}/{y}.png', attribution: 'Example' };

    it('removes a failed tile layer and permits retrying the same ID', async () => {
        const { map } = await createMap();
        const destroy = vi.spyOn(TileLayer.prototype, 'destroy');
        const create = vi.spyOn(TileLayer.prototype, 'createPipeline').mockImplementationOnce(() => { throw new Error('GPU setup failed'); });
        expect(() => map.loadTiles('basemap', { source })).toThrow(/GPU setup failed/);
        expect(map.layerManager.searchByLayerId('basemap')).toBeNull();
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(map.layerManager.searchByLayerId('parks')).not.toBeNull();
        create.mockImplementation(() => {});
        map.loadTiles('basemap', { source });
        expect(map.layerManager.searchByLayerId('basemap')).toBeInstanceOf(TileLayer);
        expect(map.layerManager.layers[0]!.layerInfo.id).toBe('basemap');
        map.destroy();
    });

    it('rejects invalid configuration without touching existing layers or a duplicate ID', async () => {
        const { map } = await createMap();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const create = vi.spyOn(TileLayer.prototype, 'createPipeline').mockImplementation(() => {});
        expect(() => new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { crs: 'EPSG:9999' }))
            .toThrow(/Unsupported workspace CRS/);
        expect(() => map.loadTiles('bad-limit', { source, maxCachedTiles: NaN }))
            .toThrow(/maxCachedTiles/);
        expect(create).not.toHaveBeenCalled();
        const parks = map.layerManager.searchByLayerId('parks');
        expect(() => map.loadTiles('parks', { source }))
            .toThrow(/already exists/);
        expect(map.layerManager.searchByLayerId('parks')).toBe(parks);
        expect(map.layerManager.layers).toHaveLength(2);
        map.destroy();
    });
});

describe('tile-only geographic views', () => {
    const source = { urlTemplate: 'https://tiles.example/{z}/{x}/{y}.png', attribution: 'Example' };
    const center = { latitude: 0, longitude: 0 };

    it('creates a standalone tile map and preserves its origin when adding overlays and another centered view', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        vi.spyOn(TileLayer.prototype, 'createPipeline').mockImplementation(() => {});
        map.setView({ center, zoom: 12 });
        map.loadTiles('imagery', { source });
        expect(map.layerManager.layers.map(layer => layer.layerInfo.typeLayer)).toEqual(['tiles']);
        expect(map.layerManager.origin[0]).toBeCloseTo(0, 6);
        expect(map.layerManager.origin[1]).toBeCloseTo(0, 6);
        expect(map.camera.getLookAt()).toEqual([0, 0, 0]);
        const distance = map.camera.getEye()[2];
        const origin = [...map.layerManager.origin];
        map.loadCollection('parks', { collection: square, type: 'polygons' });
        map.setView({ center, zoom: 13 });
        map.loadTiles('second', { source });
        expect(map.layerManager.origin).toEqual(origin);
        expect(map.camera.getEye()[2]).toBeCloseTo(distance / 2, 3);
        map.destroy();
    });

    it('rejects invalid views and rolls back tile allocation on failed GPU setup', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const create = vi.spyOn(TileLayer.prototype, 'createPipeline').mockImplementation(() => { throw new Error('GPU failure'); });
        for (const config of [{ center, zoom: NaN }, { center, zoom: -1 },
            { center: { latitude: 90, longitude: 0 } }, { center: { latitude: 0, longitude: 181 } }]) {
            expect(() => map.setView(config)).toThrow();
        }
        expect(() => map.loadTiles('invalid', { source })).toThrow(/set the view before loading tiles/i);
        expect(create).not.toHaveBeenCalled();
        expect(map.layerManager.hasOrigin).toBe(false);
        map.setView({ center, zoom: 12 });
        expect(() => map.loadTiles('failed', { source })).toThrow(/GPU failure/);
        expect(create).toHaveBeenCalledOnce();
        expect(map.layerManager.hasOrigin).toBe(true);
        expect(map.layerManager.layers).toHaveLength(0);
        map.destroy();
    });

    it('uses zoom 12 when only a center is supplied and adapts clipping to degree-based coordinates', async () => {
        const map = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false });
        await map.init();
        vi.spyOn(TileLayer.prototype, 'createPipeline').mockImplementation(() => {});
        map.setView({ center });
        map.loadTiles('imagery', { source });
        const defaultDistance = map.camera.getEye()[2];
        map.setView({ center, zoom: 12 });
        map.loadTiles('explicit', { source });
        expect(map.camera.getEye()[2]).toBe(defaultDistance);
        map.destroy();
        const degrees = new AutkMap(new FakeCanvas() as unknown as HTMLCanvasElement, { showUi: false, crs: 'EPSG:4326' });
        await degrees.init();
        degrees.setView({ center, zoom: 12 });
        degrees.loadTiles('degrees', { source });
        expect(degrees.layerManager.searchByLayerId('degrees')).toBeInstanceOf(TileLayer);
        expect(degrees.camera.getNear()).toBeLessThan(degrees.camera.getEye()[2]);
        expect(degrees.camera.getNear()).toBeGreaterThan(0);
        expect(() => degrees.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium })).toThrow(/metre-based/);
        degrees.destroy();
    });
});

describe('handing the clicks to another layer', () => {
    const { geometry: area } = square.features[0]!;
    it.each<[LayerType, Geometry]>([
        ['polygons', area],
        ['buildings', area],
        ['polylines', { type: 'LineString', coordinates: [[0, 0], [100, 100]] }],
        ['points', { type: 'Point', coordinates: [50, 50] }],
    ])('clears what is selected on %s, unless asked to keep it', async (type, geometry) => {
        for (const kind of [Triangles3DLayer, PolylineLayer, SpriteLayer]) {
            vi.spyOn(kind.prototype, 'createPipeline').mockImplementation(() => undefined);
        }
        const { map } = await createMap();
        map.loadCollection('lit', { type, collection: { type: 'FeatureCollection', features: [
            { type: 'Feature', geometry, properties: { height: 30 } },
        ] } });
        const selected = (id: string) => (map.layerManager.searchByLayerId(id) as SpriteLayer).highlightedIds;
        const select = (id: string) => map.setSelection(id, map.getFeatureIds(id));
        map.updateRenderInfo('lit', { isClick: true });
        select('lit');

        map.updateRenderInfo('parks', { isClick: true }, { keepSelection: true });
        expect(map.activeClickLayer?.layerInfo.id).toBe('parks');
        expect(selected('lit')).toEqual([0]);

        // The clicks come back to a selection that is still there, and turning them off can keep it too.
        select('parks');
        map.updateRenderInfo('lit', { isClick: true });
        expect(selected('parks')).toEqual([]);
        map.updateRenderInfo('lit', { renderInfo: { isClick: false } }, { keepSelection: true });
        expect(map.activeClickLayer).toBeNull();
        expect(selected('lit')).toEqual([0]);

        for (const change of [
            () => map.updateRenderInfo('parks', { isClick: true }),
            () => map.updateRenderInfo('lit', { isClick: false }),
        ]) {
            map.updateRenderInfo('lit', { isClick: true });
            select('lit');
            change();
            expect(selected('lit')).toEqual([]);
        }
        map.destroy();
    });
});

describe('programmatic hover', () => {
    it('emits HOVER for a feature without replacing the highlighted selection', async () => {
        const { map } = await createMap();
        const events: Array<{ layerId: string; selection: number[] }> = [];
        map.events.on(MapEvent.HOVER, event => { if (event.kind === 'feature') events.push(event); });
        map.setSelection('parks', [map.getFeatureIds('parks')[0]]);

        map.setHover('parks', [map.getFeatureIds('parks')[0]]);
        expect(events).toEqual([{ kind: 'feature', layerId: 'parks', selection: [map.getFeatureIds('parks')[0]], source: 'api' }]);
        map.setHover('parks', [map.getFeatureIds('parks')[0]]);
        expect(events).toHaveLength(1);

        map.setHover('parks', []);
        expect(events.at(-1)).toEqual({ kind: 'feature', layerId: 'parks', selection: [], source: 'api' });
        map.destroy();
    });

    it('rescales every instance after a reordered edit without replacing geometry or picking buffers', async () => {
        const { map } = await createMap();
        vi.spyOn(SpriteLayer.prototype, 'createPipeline').mockImplementation(() => {});
        const collection: FeatureCollection<import('geojson').Geometry | null> = {
            type: 'FeatureCollection',
            features: [0, 1, 2].map(i => ({
                type: 'Feature', autkId: 400 + i, properties: { value: i },
                geometry: i === 1 ? null : { type: 'MultiPoint', coordinates: [[i, 0], [i, 2]] },
            })),
        };
        map.loadCollection('lots', { collection, type: 'points' });
        const layer = map.layerManager.searchByLayerId('lots') as SpriteLayer;
        const geometry = vi.fn(), thematic = vi.fn();
        Object.assign(layer, {
            _pipeline: { updateVertexBuffers: geometry, updateThematicBuffers: thematic, destroy: vi.fn() },
            _pipelinePicking: { updateVertexBuffers: geometry, destroy: vi.fn() },
        });
        layer['syncGeometry']();
        geometry.mockClear();
        const [id] = [map.getFeatureIds('lots')[2]];
        map.setSelection('lots', [id]);
        const edited = applyCollectionChanges(collection, [
            { op: 'set', id, path: ['value'], value: 100 },
        ]).collection;
        map.updateThematic('lots', { collection: { ...edited, features: [...edited.features].reverse() },
            property: 'properties.value' });
        layer['syncGeometry']();
        layer['syncGeometry']();
        expect(Array.from(layer.thematic)).toEqual([0, 0, 100, 100]);
        expect(layer.layerRenderInfo.colormap.computedDomain).toContain(100);
        expect(layer.highlightedIds.length).toBeGreaterThan(0);
        expect(thematic).toHaveBeenCalledOnce();
        expect(geometry).not.toHaveBeenCalled();
        map.destroy();
    });

    it('validates polygon identity once for fill, borders and initial styling and again for a public edit', async () => {
        const { map } = await createMap();
        let inspections = 0;
        const feature = new Proxy({ ...square.features[0], autkId: 2 ** 40 + 9 }, {
            getOwnPropertyDescriptor(target, key) {
                if (key === 'autkId') inspections++;
                return Reflect.getOwnPropertyDescriptor(target, key);
            },
        });
        const collection = { ...square, features: [feature] };
        const params = { collection, property: 'properties.value' };
        map.loadCollection('view', { ...params, type: 'polygons' });
        expect(inspections).toBe(1);
        expect(map.getFeatureIds('view')).toEqual([2 ** 40 + 9]);
        feature.autkId = -1;
        expect(() => map.updateThematic('view', params)).toThrow(/invalid autkId/i);
        expect(() => map.loadCollection('changed', { ...params, type: 'polygons' })).toThrow(/invalid autkId/i);
        map.destroy();
    });

    it('resolves the last source feature after geometry is skipped', async () => {
        const { map } = await createMap();
        vi.spyOn(SpriteLayer.prototype, 'createPipeline').mockImplementation(() => {});
        const point = (x: number) => ({ type: 'Point' as const, coordinates: [x, 10] });
        const collection: FeatureCollection<import('geojson').Geometry | null> = {
            type: 'FeatureCollection',
            features: [point(0), null, point(20)].map((geometry, i) => ({
                type: 'Feature' as const, geometry, properties: {}, autkId: 400 + i,
            })),
        };
        map.loadCollection('sparse', { collection, type: 'points' });
        const index = map.getFeatureIds('sparse');
        const layer = map.layerManager.searchByLayerId('sparse') as SpriteLayer;
        const [last] = [index[2]];
        expect(layer.components.map(component => component.autkId)).toEqual([400, 402]);
        map.setSelection('sparse', [last]);
        expect(layer.highlightedIds).toEqual([1]);
        map.setHover('sparse', [last]);
        expect([...layer.highlightedVertices]).toEqual([0, 2]);
        map.setSkipped('sparse', [last]);
        map.setSelection('sparse', [index[1]]);
        expect(layer.highlightedIds).toEqual([]);
        const features = collection.features.map((feature, value) => ({ ...feature, properties: { value } })).reverse();
        map.updateThematic('sparse', { collection: { ...collection, features }, property: 'properties.value' });
        expect(Array.from(layer.thematic)).toEqual([0, 2]);
        map.setSelection('sparse', [last]);
        const update = (rows: typeof features) => map.updateThematic('sparse', {
            collection: { ...collection, features: rows }, property: 'properties.value',
        });
        expect(() => update([features[0], { ...features[0] }])).toThrow(/duplicate/i);
        expect(() => update(features.slice(1))).toThrow(/missing thematic/i);
        expect(() => update([features[0], { type: 'Feature', geometry: null, properties: { value: 7 } }])).toThrow(/every row/);
        expect(() => map.loadCollection('sparse', { collection, type: 'points' })).toThrow(/already exists/);
        expect(map.getFeatureIds('sparse')).toEqual(index);
        expect(Array.from(layer.thematic)).toEqual([0, 2]);
        expect(layer.highlightedIds).toEqual([1]);
        map.destroy();
    });

    it('hovers every feature of an aggregated mark', async () => {
        const { map } = await createMap();
        const second = { type: 'Feature' as const, properties: structuredClone(square.features[0]!.properties), geometry: square.features[0]!.geometry };
        second.geometry = { type: 'Polygon', coordinates: [[[200, 0], [300, 0], [300, 100], [200, 100], [200, 0]]] };
        map.loadCollection('pair', { collection: { ...square, features: [square.features[0]!, second] }, type: 'polygons' });
        const events: Array<{ layerId: string; selection: number[] }> = [];
        map.events.on(MapEvent.HOVER, event => { if (event.kind === 'feature') events.push(event); });

        const ids = [map.getFeatureIds('pair')[0], map.getFeatureIds('pair')[1]];
        map.setHover('pair', ids);
        expect(events.at(-1)).toEqual({ kind: 'feature', layerId: 'pair', selection: ids, source: 'api' });
        map.setHover('pair', []);
        expect(events.at(-1)).toEqual({ kind: 'feature', layerId: 'pair', selection: [], source: 'api' });
        map.destroy();
    });

    it('keeps one hover layer independently from the click layer', async () => {
        const { map } = await createMap();
        map.loadCollection('water', { collection: square, type: 'polygons' });
        map.updateRenderInfo('parks', { isHover: true });
        expect(map.activeHoverLayer?.layerInfo.id).toBe('parks');
        expect(map.layerManager.searchByLayerId('parks')?.layerRenderInfo.isClick).toBeFalsy();

        map.updateRenderInfo('water', { isHover: true });
        expect(map.activeHoverLayer?.layerInfo.id).toBe('water');
        expect(map.layerManager.searchByLayerId('parks')?.layerRenderInfo.isHover).toBe(false);

        map.updateRenderInfo('water', { isHover: false });
        expect(map.activeHoverLayer).toBeNull();
        map.destroy();
    });
});
