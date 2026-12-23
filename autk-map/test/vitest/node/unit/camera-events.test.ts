import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from '@urban-toolkit/autk-core';
import { MapCamera } from '../../../../src/map-camera';
import { AutkMap } from '../../../../src/map';
import { MapEvent } from '../../../../src/types-events';
import type { CameraEventData, MapEventRecord } from '../../../../src/types-events';

function createCameraMap() {
    const camera = new MapCamera(vi.fn());
    const events = new EventEmitter<MapEventRecord>();
    const map: AutkMap = Object.assign(Object.create(AutkMap.prototype), {
        _camera: camera,
        _mapEvents: events,
        _workspaceCrs: 'EPSG:3857',
        _canvas: { clientWidth: 800, clientHeight: 600 } as HTMLCanvasElement,
        _layerManager: {
            hasOrigin: true,
            origin: [0, 0] as [number, number],
            bounds: [-100, -100, 100, 100] as [number, number, number, number],
            initializeOrigin: vi.fn(),
        },
        _flatRenderPath: {
            resetCamera: () => camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 500]),
            fitBounds: () => camera.resetCamera([0, 1, 0], [10, 20, 0], [10, 20, 300]),
        },
        requestRender: vi.fn(),
    });
    return { map, camera, events };
}

describe('MapEvent.CAMERA API origin and orientation', () => {
    it('emits phase: end and source: api on setView, fitBounds, and resetCamera', () => {
        const { map, events } = createCameraMap();
        const received: CameraEventData[] = [];
        events.on(MapEvent.CAMERA, (data) => received.push(data));

        map.setView({ center: { longitude: -74.0, latitude: 40.7 }, zoom: 12 });
        map.fitBounds([-50, -50, 50, 50]);
        map.resetCamera();

        expect(received).toHaveLength(3);
        for (const ev of received) {
            expect(ev.phase).toBe('end');
            expect(ev.source).toBe('api');
            expect(ev.up).toHaveLength(3);
            expect(ev.eye).toHaveLength(3);
            expect(ev.lookAt).toHaveLength(3);
        }
    });

    it('synchronizes two maps via MapEvent.CAMERA without echo loops when ignoring api events', () => {
        const a = createCameraMap();
        const b = createCameraMap();
        let aSyncCount = 0;
        let bSyncCount = 0;

        a.events.on(MapEvent.CAMERA, (ev) => {
            if (ev.source !== 'pointer') return;
            bSyncCount++;
            b.camera.resetCamera(ev.up, ev.lookAt, ev.eye);
            b.map.emitCameraEvent(ev.phase, 'api');
        });
        b.events.on(MapEvent.CAMERA, (ev) => {
            if (ev.source !== 'pointer') return;
            aSyncCount++;
            a.camera.resetCamera(ev.up, ev.lookAt, ev.eye);
            a.map.emitCameraEvent(ev.phase, 'api');
        });

        // Simulate a 90-degree yawed pointer camera move on map A
        a.camera.resetCamera([1, 0, 0], [50, -25, 0], [50, -25, 420]);
        a.map.emitCameraEvent('end', 'pointer');

        expect(bSyncCount).toBe(1);
        expect(aSyncCount).toBe(0);
        expect(b.camera.getUp()).toEqual([1, 0, 0]);
        expect(b.camera.getLookAt()).toEqual([50, -25, 0]);
        expect(b.camera.getEye()).toEqual([50, -25, 420]);
    });
});
