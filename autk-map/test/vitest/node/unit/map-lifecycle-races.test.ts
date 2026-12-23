import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from '@urban-toolkit/autk-core';
import { MapStyle } from '../../../../src/map-style';
import { Renderer } from '../../../../src/renderer';
import { MapPickingController } from '../../../../src/map-picking';
import { AutkMapUi } from '../../../../src/map-ui';
import { MapEvent, type MapEventRecord } from '../../../../src/types-events';
import type { LayerManager } from '../../../../src/layer-manager';
import type { Layer } from '../../../../src/layer';
import type { VectorLayer } from '../../../../src/layer-vector';
import type { AutkMap } from '../../../../src/map';

afterEach(() => {
    (Renderer as unknown as { _sharedDevicePromise: Promise<GPUDevice | null> | null })._sharedDevicePromise = null;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('AutkMap GPU device recovery, teardown races, and UI isolation (R14)', () => {
    it('shares a pending request across maps and retries after an unavailable adapter', async () => {
        vi.stubGlobal('window', { devicePixelRatio: 1 });
        const device = { lost: new Promise<GPUDeviceLostInfo>(() => {}) };
        const requestDevice = vi.fn().mockResolvedValue(device);
        const requestAdapter = vi.fn().mockResolvedValueOnce(null).mockResolvedValue({ requestDevice });
        vi.stubGlobal('navigator', { gpu: { requestAdapter, getPreferredCanvasFormat: () => 'bgra8unorm' } });
        const maps = [0, 1].map(() => new Renderer({} as HTMLCanvasElement, new MapStyle()));
        const start = () => Promise.all(maps.map(renderer => renderer.initWebGPU()));
        expect(await start()).toEqual([false, false]);
        expect(requestAdapter).toHaveBeenCalledOnce();
        expect(await start()).toEqual([true, true]);
        expect(requestAdapter).toHaveBeenCalledTimes(2);
        expect(requestDevice).toHaveBeenCalledOnce();
        for (const renderer of maps) expect(renderer.device).toBe(device);
    });

    it('clears Renderer._sharedDevicePromise on rejection and on device.lost so future instances recover', async () => {
        let resolveLost!: (info: GPUDeviceLostInfo) => void;
        const firstDevice = {
            lost: new Promise<GPUDeviceLostInfo>((resolve) => { resolveLost = resolve; }),
        } as unknown as GPUDevice;
        const secondDevice = {
            lost: new Promise<GPUDeviceLostInfo>(() => {}),
        } as unknown as GPUDevice;

        const requestDevice = vi.fn<() => Promise<GPUDevice>>()
            .mockRejectedValueOnce(new Error('transient adapter error'))
            .mockResolvedValueOnce(firstDevice)
            .mockResolvedValueOnce(secondDevice);

        vi.stubGlobal('window', { devicePixelRatio: 1 });
        vi.stubGlobal('navigator', {
            gpu: {
                getPreferredCanvasFormat: () => 'bgra8unorm',
                requestAdapter: vi.fn(async () => ({ requestDevice })),
            },
        });
        vi.spyOn(console, 'error').mockImplementation(() => {});

        const canvas = {} as HTMLCanvasElement;
        const r1 = new Renderer(canvas, new MapStyle());
        expect(await r1.initWebGPU()).toBe(false);

        const r2 = new Renderer(canvas, new MapStyle());
        expect(await r2.initWebGPU()).toBe(true);
        expect(r2.device).toBe(firstDevice);

        // Simulate GPU device loss: cache clears and next instance acquires a fresh device.
        resolveLost({ reason: 'unknown', message: 'reset' } as GPUDeviceLostInfo);
        await Promise.resolve();
        await Promise.resolve();

        const r3 = new Renderer(canvas, new MapStyle());
        expect(await r3.initWebGPU()).toBe(true);
        expect(r3.device).toBe(secondDevice);
        expect(requestDevice).toHaveBeenCalledTimes(3);
    });

    it('handles picking readback rejection and removed-layer resolution without unhandled rejections or stale emissions', async () => {
        let rejectReadback!: (err: Error) => void;
        const readPickingResults = vi.fn(() => new Promise<number[]>((_, reject) => { rejectReadback = reject; }));
        const requestRender = vi.fn();
        const events = new EventEmitter<MapEventRecord>();
        const onClick = vi.fn();
        events.on(MapEvent.CLICK, onClick);

        const layer = {
            layerInfo: { id: 'buildings' },
            setSelection: vi.fn(),
        } as unknown as Layer;
        const pickableLayer = {
            toggleHighlightedIds: vi.fn(),
            highlightedIds: [],
        } as unknown as VectorLayer;
        const layerManager = {
            searchByLayerId: vi.fn(() => layer),
        } as unknown as LayerManager;

        const picking = new MapPickingController(
            { readPickingResults } as unknown as Renderer,
            layerManager,
            events,
            requestRender,
        );

        picking.resolvePickingReadback({ layer, pickableLayer, x: 10, y: 10 }, 0);
        picking.destroy();
        rejectReadback(new Error('Buffer destroyed during mapAsync'));
        await Promise.resolve();
        await Promise.resolve();

        expect(onClick).not.toHaveBeenCalled();
        expect(requestRender).not.toHaveBeenCalled();

        // Also verify a resolved readback for a removed layer is ignored.
        const picking2 = new MapPickingController(
            { readPickingResults: vi.fn(async () => [5]) } as unknown as Renderer,
            { searchByLayerId: vi.fn(() => null) } as unknown as LayerManager,
            events,
            requestRender,
        );
        picking2.resolvePickingReadback({ layer, pickableLayer, x: 10, y: 10 }, 0);
        await Promise.resolve();
        await Promise.resolve();
        expect(pickableLayer.toggleHighlightedIds).not.toHaveBeenCalled();
        expect(onClick).not.toHaveBeenCalled();
    });

    it('assigns distinct scoped DOM IDs to concurrent AutkMapUi instances', () => {
        const uiA = new AutkMapUi({} as AutkMap) as unknown as { scopedId(base: string): string };
        const uiB = new AutkMapUi({} as AutkMap) as unknown as { scopedId(base: string): string };

        expect(uiA.scopedId('autkMapUi')).not.toBe(uiB.scopedId('autkMapUi'));
        expect(uiA.scopedId('autkMapLegend')).not.toBe(uiB.scopedId('autkMapLegend'));
        expect(uiA.scopedId('autkMapUi')).toMatch(/^autkMapUi-\d+$/);
        expect(uiB.scopedId('autkMapUi')).toMatch(/^autkMapUi-\d+$/);
    });
});
