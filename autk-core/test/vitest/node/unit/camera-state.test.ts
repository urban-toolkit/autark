import { describe, expect, it } from 'vitest';
import { Camera } from '../../../../src';

const projections = ['perspective', 'orthographic'] as const;

describe('camera snapshots', () => {
    it.each(projections)('restores a navigated %s view into a camera in the other mode', (projection) => {
        const source = new Camera();
        source.resize(800, 600);
        source.resetCamera([0, 1, 0], [100, 200, 80], [100, 200, 1200], 20_000, 0.5);
        source.setProjection(projection);
        source.pitch(-0.6);
        source.translate(0.12, -0.08);
        source.zoom(-0.7, 0.3, 0.75);
        source.update();

        const restored = new Camera();
        restored.resize(800, 600);
        restored.setProjection(projection === 'perspective' ? 'orthographic' : 'perspective');
        restored.restoreState(JSON.parse(JSON.stringify(source.saveState())));

        expect(restored.getProjection()).toBe(projection);
        expect(restored.getNear()).toBe(0.5);
        expect(restored.getFar()).toBe(20_000);
        expect(restored.getViewProjectionMatrix()).toEqual(source.getViewProjectionMatrix());
        expect(restored.getGroundPoint(0.3, 0.75, 10_000)).toEqual(source.getGroundPoint(0.3, 0.75, 10_000));

        // A perspective snapshot also preserves the scale a later switch to orthographic uses.
        source.setProjection('orthographic');
        restored.setProjection('orthographic');
        expect(restored.getViewProjectionMatrix()).toEqual(source.getViewProjectionMatrix());
    });

    it.each(projections)('restores fixed bounds and the %s mode that follows a reset', (projection) => {
        const source = new Camera();
        source.resize(800, 600);
        source.setProjection(projection);
        source.setOrthographicBounds(-10, 900, -200, 300);

        const restored = new Camera();
        restored.resize(400, 300);
        restored.restoreState(source.saveState());
        expect(restored.getProjection()).toBe('orthographic');
        expect(restored.getViewportWidth()).toBe(400);
        expect(restored.getViewProjectionMatrix()).toEqual(source.getViewProjectionMatrix());

        restored.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 100]);
        expect(restored.getProjection()).toBe(projection);
    });
});

it('tracks viewport dimensions and scales marker sizing with eye height', () => {
    const camera = new Camera();
    camera.resize(900, 600);
    expect([camera.getViewportWidth(), camera.getViewportHeight()]).toEqual([900, 600]);
    const scale = (height: number) => {
        camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, height], 5000, 1);
        return camera.getZoomScale();
    };
    expect(scale(200)).toBeCloseTo(2 * scale(100));
});

it('projects the near and far planes to WebGPU depths zero and one', () => {
    const projection = Camera.buildViewProjection({
        eye: [0, 0, 0], lookAt: [0, 0, -1], up: [0, 1, 0],
        fovDeg: 90, aspect: 2, near: 1, far: 100,
    });
    const depth = (z: number) => (projection[10] * z + projection[14]) / (projection[11] * z + projection[15]);
    expect(depth(-1)).toBeCloseTo(0, 6);
    expect(depth(-100)).toBeCloseTo(1, 6);
});
