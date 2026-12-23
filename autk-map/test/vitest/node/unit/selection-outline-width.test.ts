import { describe, expect, it, vi } from 'vitest';
import { MapCamera } from '../../../../src/map-camera';
import { FlatMapRenderPath } from '../../../../src/map-flat';

// Exercise the actual render-path width calculation without requiring a GPU.
describe('flat selection outline width', () => {
    it.each(['perspective', 'orthographic'] as const)('preserves screen width after panning (%s)', projection => {
        const camera = new MapCamera(vi.fn());
        camera.resize(800, 600);
        camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 5000]);
        camera.setProjection(projection);
        camera.update();
        const overlays = vi.fn((width: number) => {
            expect(width).toBeGreaterThan(0);
            return [];
        });
        const pass = { end: vi.fn() };
        const path = Object.create(FlatMapRenderPath.prototype) as FlatMapRenderPath;
        Object.assign(path, {
            camera,
            layerManager: { layers: [] },
            renderer: { start: vi.fn(), pixelHeight: 600, devicePixelRatio: 1, beginMainRenderPass: () => pass },
            getOverlayLayers: overlays,
        });
        const draw = () => (path as unknown as { renderScene(): void }).renderScene();
        draw();
        const before = overlays.mock.calls[0][0];
        camera.translate(0.1, 0);
        camera.update();
        draw();
        expect(overlays.mock.calls[1][0]).toBeCloseTo(before, 4);
        expect(before).toBeGreaterThan(1);
    });
});
