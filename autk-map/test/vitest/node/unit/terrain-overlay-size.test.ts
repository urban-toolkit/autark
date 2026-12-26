import { describe, expect, it, vi } from 'vitest';
import { StaticHeightSource } from '../../../../src/height-source';
import { MapCamera } from '../../../../src/map-camera';
import { TerrainMapRenderPath } from '../../../../src/map-terrain';

const HALF = 20_000, SAMPLES = 401;

interface View {
    /** Elevation of the ground at a workspace point. */
    height?: (x: number, y: number) => number;
    /** Height of the camera above the sea, looking straight down. */
    eye: number;
    /** The rectangle of ground in view is this far from the camera. */
    distance?: number;
    projection?: 'perspective' | 'orthographic';
    pixels?: [number, number];
}

/** The part of a 4,096 pixel overlay that a frame draws for the ground in view. */
function drawn({ height = () => 0, eye, distance = eye, projection = 'perspective', pixels = [300, 200] }: View) {
    const [width, tall] = pixels;
    const camera = new MapCamera(vi.fn());
    camera.resize(width, tall);
    camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, eye]);
    camera.setProjection(projection);
    camera.update();
    const cell = 2 * HALF / (SAMPLES - 1);
    const data = Float32Array.from({ length: SAMPLES ** 2 }, (_, i) =>
        height(-HALF + (i % SAMPLES) * cell, -HALF + Math.floor(i / SAMPLES) * cell));
    const path = Object.assign(Object.create(TerrainMapRenderPath.prototype) as TerrainMapRenderPath, {
        camera,
        renderer: { overlayWidth: 4096, overlayHeight: 4096, pixelWidth: width, pixelHeight: tall },
        heightSource: new StaticHeightSource({
            width: SAMPLES, height: SAMPLES, originX: -HALF, originY: -HALF, cellSizeX: cell, cellSizeY: cell,
            bounds: [-HALF, -HALF, HALF, HALF], minHeight: data.reduce((a, b) => Math.min(a, b)),
            maxHeight: data.reduce((a, b) => Math.max(a, b)), data,
        }),
    });
    const halfHeight = distance * Math.tan(camera.getFovyRadians() / 2), halfWidth = halfHeight * width / tall;
    return (path as unknown as {
        computeTerrainOverlayPixelRect(bounds: number[]): { x: number; y: number; width: number; height: number };
    }).computeTerrainOverlayPixelRect([-halfWidth, -halfHeight, halfWidth, halfHeight]);
}

describe('size of the terrain overlay', () => {
    it.each(['perspective', 'orthographic'] as const)('gives each pixel of the canvas one of its own (%s)', projection => {
        expect(drawn({ eye: 1000, projection })).toEqual({ x: 1898, y: 1948, width: 300, height: 200 });
        expect(drawn({ eye: 6000, projection, pixels: [900, 1200] })).toMatchObject({ width: 900, height: 1200 });
    });

    it('measures from the ground in view, whatever its elevation and the mountains around it', () => {
        expect(drawn({ height: () => 1600, eye: 2600, distance: 1000 })).toMatchObject({ width: 300, height: 200 });
        const mountains = (x: number, y: number) => Math.hypot(x, y) > 3000 ? 900 : 0;
        expect(drawn({ height: mountains, eye: 1000 })).toMatchObject({ width: 300, height: 200 });
    });

    it('draws more of it when a hill comes nearer', () => {
        // The camera is half as far from the top of the hill as from the ground around it.
        const hill = (x: number, y: number) => Math.hypot(x, y) < 200 ? 500 : 0;
        expect(drawn({ height: hill, eye: 1000 })).toMatchObject({ width: 600, height: 400 });
    });

    it('fills the texture when the canvas shows more, or the camera is among the hills', () => {
        expect(drawn({ eye: 1000, pixels: [9000, 6000] })).toEqual({ x: 0, y: 682, width: 4096, height: 2731 });
        const hills = (x: number, y: number) => Math.hypot(x, y) > 200 ? 1200 : 0;
        expect(drawn({ height: hills, eye: 1000 })).toMatchObject({ width: 4096 });
    });
});
