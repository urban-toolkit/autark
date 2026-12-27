import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter, lonLatToCrs } from '@urban-toolkit/autk-core';
import { MapCamera } from '../../../../src/map-camera';
import { AutkMap } from '../../../../src/map';
import type { MapView } from '../../../../src/api';
import { MapEvent } from '../../../../src/types-events';
import type { MapEventRecord } from '../../../../src/types-events';

const center = { longitude: -73.97, latitude: 40.78 };

function createMap(crs = 'EPSG:3857') {
    const camera = new MapCamera(vi.fn());
    camera.resize(800, 600);
    const events = new EventEmitter<MapEventRecord>();
    const origin = lonLatToCrs(crs, -74, 40.7);
    const map: AutkMap = Object.assign(Object.create(AutkMap.prototype), {
        _camera: camera, _mapEvents: events, _workspaceCrs: crs,
        _canvas: { clientWidth: 800, clientHeight: 600 },
        _layerManager: { hasOrigin: true, origin, initializeOrigin: vi.fn() },
        requestRender: vi.fn(),
    });
    return { map, camera, events };
}

function expectView(actual: MapView | null, expected: MapView) {
    expect(actual).not.toBeNull();
    expect(actual!.center.longitude).toBeCloseTo(expected.center.longitude, 5);
    expect(actual!.center.latitude).toBeCloseTo(expected.center.latitude, 5);
    expect(actual!.zoom).toBeCloseTo(expected.zoom, 3);
    expect(actual!.bearing).toBeCloseTo(expected.bearing, 3);
    expect(actual!.pitch).toBeCloseTo(expected.pitch, 3);
}

describe('geographic views', () => {
    it.each(['EPSG:3857', 'EPSG:3395', 'EPSG:32618', 'EPSG:4326'])('restores a view in %s', crs => {
        const { map } = createMap(crs);
        for (const view of [
            { center, zoom: 14, bearing: 0, pitch: 0 },
            { center, zoom: 12.5, bearing: -120, pitch: 60 },
            { center, zoom: 16, bearing: 45, pitch: 0 },
        ]) for (const projection of ['perspective', 'orthographic'] as const) {
            map.setView({ ...view, projection });
            expectView(map.getView(), view);
        }
    });

    it.each([0, 30])('restores the zoom boundary at %i', zoom => {
        const { map } = createMap();
        map.setView({ center, zoom });
        const view = map.getView()!;
        expect(view.zoom).toBe(zoom);
        map.setView(view);
    });

    it('returns null for views that cannot be restored through setView', async () => {
        const { map, camera } = createMap();
        camera.setOrthographicBounds(0, 100, 0, 100);
        expect(map.getView()).toBeNull();
        camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 1e9]);
        expect(map.getView()).toBeNull();
        await map.flyTo({ center });
        expect(map.getView()!.zoom).toBeCloseTo(12);
        camera.pitch(0.1);
        expect(map.getView()).toBeNull();
        map.setView({ center });
        Object.assign(map.canvas, { clientWidth: 0 });
        expect(map.getView()).toBeNull();
    });

    it('faces the bearing and tilts by the pitch', () => {
        const { map, camera } = createMap();
        map.setView({ center, zoom: 14, bearing: 90, pitch: 30 });
        const { direction } = camera.saveState();
        expect(direction[0]).toBeCloseTo(0.5, 5); // looks east
        expect(direction[1]).toBeCloseTo(0, 5);
        expect(direction[2]).toBeCloseTo(-Math.cos(Math.PI / 6), 5);
    });

    it('follows user navigation', () => {
        const { map, camera } = createMap();
        map.setView({ center, zoom: 14 });
        camera.zoom(-1, 0.5, 0.5);
        camera.yaw(0.1);
        camera.pitch(-0.1);
        const view = map.getView()!;
        expect(view.zoom).not.toBeCloseTo(14, 2);
        expect(Math.abs(view.bearing)).toBeGreaterThan(1);
        const before = camera.saveState();
        map.setView(view);
        const after = camera.saveState();
        for (const key of ['eye', 'direction', 'up'] as const) {
            for (let i = 0; i < 3; i++) expect(after[key][i]).toBeCloseTo(before[key][i]!, 1);
        }
    });

    it('has no view without an origin or when looking away from the ground', () => {
        const { map, camera } = createMap();
        camera.resetCamera([0, 0, 1], [0, 100, 50], [0, 0, 50]);
        expect(map.getView()).toBeNull();
        map.setView({ center });
        Object.assign(map.layerManager, { hasOrigin: false });
        expect(map.getView()).toBeNull();
    });

    it.each([{ pitch: 90 }, { pitch: -1 }, { pitch: NaN }, { bearing: Infinity }])('rejects %o', async angles => {
        const { map, camera } = createMap();
        map.setView({ center });
        const eye = camera.getEye();
        expect(() => map.setView({ center, ...angles })).toThrow(/bearing/);
        await expect(map.flyTo({ center, ...angles })).rejects.toThrow(/bearing/);
        expect(camera.getEye()).toEqual(eye);
    });
});

describe('flights', () => {
    let now = 0;
    const frames = new Map<number, FrameRequestCallback>();
    /** Runs one animation frame, and the promise callbacks it leads to. */
    const frame = async (time: number) => {
        now = time;
        const due = [...frames.values()];
        frames.clear();
        due.forEach(callback => callback(time));
        await Promise.resolve();
    };
    beforeEach(() => {
        now = 0;
        frames.clear();
        let id = 0;
        vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
            frames.set(++id, callback);
            return id;
        });
        vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
        vi.spyOn(performance, 'now').mockImplementation(() => now);
    });
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    const from = { center, zoom: 12, bearing: 170, pitch: 0 };
    const to = { center: { longitude: -73.95, latitude: 40.8 }, zoom: 14, bearing: -170, pitch: 40 };

    it('passes the midpoint the shorter way around, and arrives exactly', async () => {
        const { map, events } = createMap();
        map.setView(from);
        const phases: string[] = [];
        events.on(MapEvent.CAMERA, event => phases.push(`${event.phase} ${event.source}`));
        let arrived = false;
        const flight = map.flyTo(to, { duration: 100 }).then(() => { arrived = true; });
        await frame(50);
        const middle = map.getView()!;
        expect(Math.abs(middle.bearing)).toBeCloseTo(180, 3);
        expect(middle.zoom).toBeCloseTo(13, 3);
        expect(middle.pitch).toBeCloseTo(20, 3);
        expect(arrived).toBe(false);
        await frame(120);
        await flight;
        expectView(map.getView(), to);
        expect(phases).toEqual(['start api', 'move api', 'end api']);
        expect(frames.size).toBe(0);
    });

    it.each([
        ['a gesture', (map: AutkMap) => map.emitCameraEvent('start', 'pointer')],
        ['a gesture already under way', (map: AutkMap) => map.emitCameraEvent('move', 'pointer')],
        ['setView', (map: AutkMap) => map.setView(from)],
    ])('is ended by %s', async (_name, interrupt) => {
        const { map } = createMap();
        map.setView(from);
        const flight = map.flyTo(to, { duration: 100 });
        await frame(50);
        interrupt(map);
        expect(frames.size).toBe(0);
        const view = map.getView()!;
        await frame(60);
        await flight;
        expectView(map.getView(), view);
        expect(frames.size).toBe(0);
    });

    it('captures the entire destination before notifying start listeners', async () => {
        const { map, camera, events } = createMap();
        map.setView(from);
        const target = { ...to, center: { ...to.center }, projection: 'orthographic' as const };
        events.on(MapEvent.CAMERA, ({ phase }) => {
            if (phase !== 'start') return;
            target.center.latitude = 41;
            Object.assign(target, { zoom: 18, bearing: 90, pitch: 0, projection: 'perspective' });
        });
        const flight = map.flyTo(target, { duration: 100 });
        await frame(50);
        expect(map.getView()!.center.latitude).toBeCloseTo(40.79, 5);
        expect(map.getView()!.zoom).toBeCloseTo(13, 3);
        await frame(100);
        await flight;
        expectView(map.getView(), to);
        expect(camera.getProjection()).toBe('orthographic');
    });

    it.each(['start', 'move'])('keeps a view set by a synchronous %s listener', async phase => {
        const { map, events } = createMap();
        map.setView(from);
        const replacement = { ...from, zoom: 16 };
        events.on(MapEvent.CAMERA, event => {
            if (event.phase === phase) map.setView(replacement);
        });
        const flight = map.flyTo(to, { duration: 100 });
        await frame(50);
        expect(frames.size).toBe(0);
        await frame(100);
        await flight;
        expectView(map.getView(), replacement);
    });

    it('keeps a second flight started by the first start listener', async () => {
        const { map, events } = createMap();
        map.setView(from);
        let started = false;
        let second: Promise<void> | undefined;
        events.on(MapEvent.CAMERA, ({ phase }) => {
            if (phase !== 'start' || started) return;
            started = true;
            second = map.flyTo(to);
        });
        const first = map.flyTo(from);
        expect(frames.size).toBe(1);
        await frame(300);
        await Promise.all([first, second]);
        expectView(map.getView(), to);
    });

    it('preserves a flight when a replacement is invalid', async () => {
        const { map } = createMap();
        map.setView(from);
        const flight = map.flyTo(to);
        await expect(map.flyTo({ ...from, pitch: 90 })).rejects.toThrow(/pitch/);
        await frame(300);
        await flight;
        expectView(map.getView(), to);
    });

    it('is replaced by a second flight, and continues through a resize', async () => {
        const { map, camera } = createMap();
        map.setView(from);
        const first = map.flyTo(from, { duration: 100 });
        const second = map.flyTo(to, { duration: 100 });
        await frame(50);
        await first;
        camera.resize(400, 600);
        await frame(100);
        await second;
        expectView(map.getView(), to);
    });

    it('jumps with no duration and rejects an invalid one', async () => {
        const { map } = createMap();
        map.setView(from);
        await map.flyTo(to, { duration: 0 });
        expectView(map.getView(), to);
        await expect(map.flyTo(from, { duration: -1 })).rejects.toThrow(/duration/);
    });
});
