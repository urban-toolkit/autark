import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutkMap } from '../src/map';
import { MapCamera } from '../src/map-camera';
import { RegionDrawer } from '../src/region-drawer';

const WIDTH = 800, HEIGHT = 600;

/** The parts of an AutkMap that screenToLonLat and lonLatToScreen read, over a real camera centered on Midtown. */
function mapAt(tilt = 0): { map: AutkMap; camera: MapCamera } {
    const camera = new MapCamera(vi.fn());
    camera.resize(WIDTH, HEIGHT);
    camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 5000]);
    if (tilt) camera.pitch(tilt);
    camera.update();
    const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: WIDTH, height: HEIGHT }), dispatchEvent: vi.fn() };
    const map = Object.assign(Object.create(AutkMap.prototype) as AutkMap, {
        _canvas: canvas, _camera: camera, _workspaceCrs: 'EPSG:3857',
        _layerManager: { origin: lonLatToCrs('EPSG:3857', -73.985, 40.758) },
    });
    return { map, camera };
}

/** Just enough DOM for the drawer: an element that records its listeners, and animation frames run by hand. */
class FakeElement {
    style = { cssText: '', pointerEvents: '' };
    children: FakeElement[] = [];
    listeners: Record<string, (event: unknown) => void> = {};
    constructor(readonly tag = 'svg') {}
    setAttribute(): void {}
    appendChild(child: FakeElement): void { this.children.push(child); }
    replaceChildren(): void { this.children = []; }
    addEventListener(type: string, listener: (event: unknown) => void): void { this.listeners[type] = listener; }
    setPointerCapture(): void {}
    releasePointerCapture(): void {}
    remove(): void {}
}

let frames: (() => void)[] = [];
beforeEach(() => {
    frames = [];
    vi.stubGlobal('document', {
        createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
    });
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

function drawer(map: AutkMap) {
    const host = new FakeElement('div');
    const drawn = new RegionDrawer(map, host as unknown as HTMLElement);
    const svg = host.children[0];
    const at = (type: string, [x, y]: [number, number]) => svg.listeners[type]({ clientX: x, clientY: y, pointerId: 1, preventDefault: vi.fn() });
    const click = (point: [number, number]) => { at('pointerdown', point); at('pointerup', point); };
    return { drawn, svg, at, click };
}

describe('screenToLonLat and lonLatToScreen', () => {
    it('are inverses on the ground', () => {
        const { map } = mapAt(-0.6);
        for (const [px, py] of [[400, 300], [100, 550], [700, 450]] as [number, number][]) {
            const lonLat = map.screenToLonLat(px, py)!;
            const [x, y] = map.lonLatToScreen(...lonLat)!;
            expect(x).toBeCloseTo(px, 3);
            expect(y).toBeCloseTo(py, 3);
        }
    });

    it('give no ground point above the horizon of a tilted view', () => {
        const { map } = mapAt(-1.3);   // tilted up to about 75 degrees from straight down
        const ground = map.screenToLonLat(400, HEIGHT - 5);
        expect(ground).not.toBeNull();
        expect(ground!.every(Number.isFinite)).toBe(true);
        expect(map.screenToLonLat(400, 5)).toBeNull();
    });
});

describe('RegionDrawer', () => {
    it('keeps a vertex where it was clicked when the map zooms before the polygon is finished', () => {
        const { map, camera } = mapAt();
        const { drawn, click } = drawer(map);
        const rings: [number, number][][] = [];
        drawn.events.on('region', ({ ring }) => rings.push(ring));
        drawn.setTool('polygon');
        const first = map.screenToLonLat(200, 200)!;
        click([200, 200]);
        camera.zoom(-2, 0.7, 0.7);
        camera.update();
        frames.splice(0).forEach(frame => frame());   // the preview follows the zoom
        click([600, 200]);
        click([600, 500]);
        const start = map.lonLatToScreen(...first)!;
        click(start);                                  // clicking the first vertex, where it now is, finishes
        expect(rings).toHaveLength(1);
        expect(rings[0]).toHaveLength(4);
        expect(rings[0][0][0]).toBeCloseTo(first[0], 9);
        expect(rings[0][0][1]).toBeCloseTo(first[1], 9);
        expect(rings[0][3]).toEqual(rings[0][0]);
        expect(rings[0][3]).not.toBe(rings[0][0]);
    });

    it('ignores clicks above the horizon', () => {
        const { map } = mapAt(-1.3);
        const { drawn, svg, click, at } = drawer(map);
        const shapes: { ring?: unknown[] }[] = [];
        drawn.events.on('region', shape => shapes.push(shape));
        drawn.events.on('arrow', shape => shapes.push(shape));
        drawn.setTool('polygon');
        for (const point of [[100, 590], [700, 590], [400, 5], [400, 500]] as [number, number][]) click(point);
        svg.listeners.dblclick({ preventDefault: vi.fn() });
        expect(shapes.map(shape => shape.ring?.length)).toEqual([4]);   // three vertices on the ground, closed
        drawn.setTool('arrow');
        at('pointerdown', [400, 590]);
        at('pointerup', [400, 5]);
        at('pointerdown', [400, 5]);
        at('pointerup', [400, 590]);
        expect(shapes).toHaveLength(1);
        drawn.setTool('rectangle');
        at('pointerdown', [100, 590]);
        at('pointerup', [700, 450]);
        expect(shapes).toHaveLength(2);
        drawn.destroy();
    });
});
