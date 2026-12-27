import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DrawnShapes, INSTANCE_FLOATS, INSTANCE_KINDS, placeShapes, type DrawnShape } from '../../../../src/drawn-shapes';
import { AutkMap } from '../../../../src/map';
import { MapCamera } from '../../../../src/map-camera';
import { RegionDrawer, RegionDrawerEvent } from '../../../../src/region-drawer';

const WIDTH = 800, HEIGHT = 600;

/** The parts of an AutkMap that screenToLonLat and lonLatToScreen read, over a real camera centered on Midtown. */
function mapAt(tilt = 0, options: { hasOrigin?: boolean; width?: number; height?: number; distance?: number } = {}): { map: AutkMap; camera: MapCamera } {
    const width = options.width ?? WIDTH;
    const height = options.height ?? HEIGHT;
    const camera = new MapCamera(vi.fn());
    camera.resize(width || WIDTH, height || HEIGHT);
    camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, options.distance ?? 5000]);
    if (tilt) camera.pitch(tilt);
    camera.update();
    const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }), dispatchEvent: vi.fn() };
    const map = Object.assign(Object.create(AutkMap.prototype) as AutkMap, {
        _canvas: canvas, _camera: camera, _workspaceCrs: 'EPSG:3857',
        _layerManager: { hasOrigin: options.hasOrigin ?? true, origin: lonLatToCrs('EPSG:3857', -73.985, 40.758) },
        // The layout of the canvas, which the page can show at another width and height.
        _renderer: { cssWidth: WIDTH, cssHeight: HEIGHT },
        requestRender: vi.fn(),
        setDrawnShapes: (_tool: object, read: typeof shapes) => { shapes = read; },
    });
    return { map, camera };
}

type XY = [number, number];

/** What the drawer gives the map to paint: `setDrawnShapes` keeps it here. */
let shapes: (() => readonly DrawnShape[]) | null = null;

/** What the map paints for the drawer now, instance by instance: its kind, its ends in canvas pixels and its color. */
function painted(map: AutkMap) {
    const data = placeShapes(map, shapes?.() ?? []);
    const kinds = Object.keys(INSTANCE_KINDS) as (keyof typeof INSTANCE_KINDS)[];
    return Array.from({ length: data.length / INSTANCE_FLOATS }, (_, i) => {
        const values = data.slice(i * INSTANCE_FLOATS, (i + 1) * INSTANCE_FLOATS);
        const color = '#' + Array.from(values.slice(6, 9), value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
        return { kind: kinds[values[10]], from: [values[0], values[1]] as XY, to: [values[2], values[3]] as XY, color, alpha: values[9] };
    });
}

function expectAt(points: XY[], expected: XY[]) {
    expect(points).toHaveLength(expected.length);
    points.forEach(([x, y], i) => {
        expect(x).toBeCloseTo(expected[i][0], 1);
        expect(y).toBeCloseTo(expected[i][1], 1);
    });
}

/** Just enough DOM for the drawer: an element that records its listeners, and animation frames run by hand. */
class FakeElement {
    style = { cssText: '', pointerEvents: '' };
    children: FakeElement[] = [];
    listeners: Record<string, (event: unknown) => void> = {};
    constructor(readonly tag = 'div') {}
    appendChild(child: FakeElement): void { this.children.push(child); }
    addEventListener(type: string, listener: (event: unknown) => void): void { this.listeners[type] = listener; }
    setPointerCapture(): void {}
    hasPointerCapture(): boolean { return true; }
    releasePointerCapture(): void {}
    remove(): void {}
}

let frames: (() => void)[] = [];
beforeEach(() => {
    frames = [];
    shapes = null;
    vi.stubGlobal('document', {
        createElement: (tag: string) => new FakeElement(tag),
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
    });
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

function drawer(map: AutkMap) {
    const host = new FakeElement('div');
    const drawn = new RegionDrawer(map, host as unknown as HTMLElement);
    const surface = host.children[0];
    const at = (type: string, [x, y]: [number, number]) => surface.listeners[type]({ clientX: x, clientY: y, pointerId: 1, preventDefault: vi.fn() });
    const click = (point: [number, number]) => { at('pointerdown', point); at('pointerup', point); };
    return { drawn, surface, at, click };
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

    it('give the ground in every corner of a tilted view of a region', () => {
        const { map } = mapAt(-1, { distance: 220_000 });
        for (const [px, py] of [[4, 3], [796, 3], [4, 597], [796, 597]] as [number, number][]) {
            const lonLat = map.screenToLonLat(px, py);
            expect(lonLat).not.toBeNull();
            const [x, y] = map.lonLatToScreen(...lonLat!)!;
            expect(x).toBeCloseTo(px, 3);
            expect(y).toBeCloseTo(py, 3);
        }
    });

    it('give no ground point past the far plane, where the view draws nothing', () => {
        const { map, camera } = mapAt(-1.3);
        expect(camera.getWorldRayDirection(0.5, 1 - 100 / HEIGHT)[2]).toBeLessThan(0);   // still under the horizon
        expect(map.screenToLonLat(400, 100)).toBeNull();
        expect(map.screenToLonLat(400, 110)).not.toBeNull();
    });
});

describe('RegionDrawer', () => {
    it('keeps an unfilled boundary through drawing, cancellation and camera changes until explicitly cleared', () => {
        const { map, camera } = mapAt();
        const { drawn, surface, click } = drawer(map);
        const corners: XY[] = [[200, 200], [600, 200], [600, 500]];
        const ring = [...corners, corners[0]].map(([x, y]) => map.screenToLonLat(x, y)!);
        drawn.setBoundary(ring, '#304689');
        const shown = (kind: string, color?: string) => painted(map).filter(shape => shape.kind === kind && (color ?? shape.color) === shape.color);
        const boundary = () => shown('boundary', '#304689');
        const markers = () => shown('marker', '#304689').map(({ from }) => from);
        const before = boundary();
        expectAt(before.map(({ from }) => from), corners);
        expectAt(before.map(({ to }) => to), [corners[1], corners[2], corners[0]]);
        expect(shown('fill')).toHaveLength(0);
        expectAt(markers(), corners);

        drawn.setTool('polygon');
        click([350, 350]);
        click([420, 420]);
        expect(boundary()).toEqual(before);
        expect(markers()).toHaveLength(3);
        expect(shown('marker')).toHaveLength(5);
        expect(drawn.cancel()).toBe(true);
        drawn.setTool('none');
        expect(boundary()).toEqual(before);
        expect(surface.style.pointerEvents).toBe('none');
        expect(surface.children).toHaveLength(0);

        camera.zoom(-1, 0.5, 0.5);
        camera.update();
        const moved = ring.slice(0, 3).map(point => map.lonLatToScreen(...point)!);
        expect(boundary()).not.toEqual(before);
        expectAt(boundary().map(({ from }) => from), moved);
        expectAt(markers(), moved);
        Object.defineProperty(map, 'hasTerrain', { value: true });
        drawn.setBoundary(ring.slice(0, 3), '#304689');
        expect(boundary().length).toBeGreaterThan(3);
        expectAt(markers(), moved);
        drawn.setBoundaries([{ ring, color: '#304689' }, { ring: ring.slice(0, 3), color: '#943b09', markers: false }]);
        expect(boundary().length).toBeGreaterThan(3);
        expect(shown('boundary', '#943b09').length).toBeGreaterThan(3);
        expect(shown('marker')).toHaveLength(3);
        drawn.setBoundary(null);
        expect(painted(map)).toHaveLength(0);
        camera.zoom(-1, 0.5, 0.5);
        expect(frames).toHaveLength(0);
        drawn.destroy();
        expect(shapes).toBeNull();
    });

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
        // The preview follows the zoom.
        expectAt(painted(map).filter(({ kind }) => kind === 'marker').map(({ from }) => from), [map.lonLatToScreen(...first)!]);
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
        const { drawn, surface, click, at } = drawer(map);
        const shapes: ({ ring: unknown[] } | { from: unknown; to: unknown })[] = [];
        drawn.events.on('region', shape => shapes.push(shape));
        drawn.events.on('arrow', shape => shapes.push(shape));
        drawn.setTool('polygon');
        for (const point of [[100, 590], [700, 590], [400, 5], [400, 500]] as [number, number][]) click(point);
        surface.listeners.dblclick({ preventDefault: vi.fn() });
        expect(shapes.map(shape => 'ring' in shape ? shape.ring.length : undefined)).toEqual([4]);   // three vertices on the ground, closed
        drawn.setTool('arrow');
        at('pointerdown', [400, 590]);
        at('pointermove', [400, 5]);
        expect(painted(map)).toHaveLength(0);   // as nothing comes of it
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

    it('returns null when map has no origin or zero-size canvas', () => {
        const { map: noOrigin } = mapAt(0, { hasOrigin: false });
        expect(noOrigin.screenToLonLat(400, 300)).toBeNull();
        expect(noOrigin.lonLatToScreen(-73.985, 40.758)).toBeNull();

        const { map: zeroCanvas } = mapAt(0, { width: 0, height: 0 });
        expect(zeroCanvas.screenToLonLat(0, 0)).toBeNull();
        expect(zeroCanvas.lonLatToScreen(-73.985, 40.758)).toBeNull();
    });

    it('does not poll requestAnimationFrame while idle, ignores non-primary buttons and editable keydowns, and handles pointercancel', () => {
        const { map, camera } = mapAt();
        const keyListeners: ((event: unknown) => void)[] = [];
        vi.stubGlobal('document', {
            createElement: (tag: string) => new FakeElement(tag),
            addEventListener: (_type: string, fn: (event: unknown) => void) => { keyListeners.push(fn); },
            removeEventListener: vi.fn(),
        });
        const { drawn, surface, click } = drawer(map);
        const regions: unknown[] = [];
        drawn.events.on(RegionDrawerEvent.REGION, payload => regions.push(payload));

        drawn.setTool('polygon');
        vi.mocked(map.requestRender).mockClear();
        click([200, 200]);
        // Placing a vertex asks the map for one frame, and must not start a continuous 60fps animation loop while idle.
        expect(map.requestRender).toHaveBeenCalledOnce();
        expect(frames).toHaveLength(0);
        // A camera change draws a frame of the map, which reads the shapes. The drawer adds none.
        camera.zoom(-1, 0.5, 0.5);
        expect(map.requestRender).toHaveBeenCalledOnce();
        expect(frames).toHaveLength(0);

        // Right-click must not add vertices.
        surface.listeners.pointerup({ clientX: 500, clientY: 500, pointerId: 1, button: 2, preventDefault: vi.fn() });
        click([600, 200]);
        click([600, 500]);

        // Enter inside an <input> must not finish the polygon.
        keyListeners.forEach(fn => fn({ key: 'Enter', target: { tagName: 'INPUT' } }));
        expect(regions).toHaveLength(0);

        // Enter outside inputs finishes the polygon.
        const preventDefault = vi.fn();
        keyListeners.forEach(fn => fn({ key: 'Enter', target: { tagName: 'BODY' }, preventDefault }));
        expect(preventDefault).toHaveBeenCalledOnce();
        expect(regions).toHaveLength(1);

        // pointercancel clears an in-progress drag cleanly.
        drawn.setTool('arrow');
        surface.listeners.pointerdown({ clientX: 200, clientY: 200, pointerId: 7, button: 0, preventDefault: vi.fn() });
        surface.listeners.pointermove({ clientX: 250, clientY: 250, pointerId: 7, preventDefault: vi.fn() });
        expect(painted(map)).not.toHaveLength(0);
        surface.listeners.pointercancel({ clientX: 250, clientY: 250, pointerId: 7, preventDefault: vi.fn() });
        expect(painted(map)).toHaveLength(0);
        surface.listeners.pointerup({ clientX: 500, clientY: 500, pointerId: 7, button: 0, preventDefault: vi.fn() });
        expect(frames).toHaveLength(0);

        // Post-destroy setTool is a no-op.
        drawn.destroy();
        drawn.setTool('polygon');
        expect(drawn.tool).toBe('none');
    });

    it('draws rectangles as true ground-plane rectangles projected in perspective when the map is tilted', () => {
        const { map } = mapAt(-0.8);
        const { drawn, at } = drawer(map);
        const rings: [number, number][][] = [];
        drawn.events.on(RegionDrawerEvent.REGION, ({ ring }) => rings.push(ring));

        drawn.setTool('rectangle');
        at('pointerdown', [260, 520]);
        at('pointermove', [540, 340]);

        // Live preview must be a tinted polygon in perspective, not an upright screen-space rectangle.
        const preview = painted(map);
        expect(preview.filter(({ kind }) => kind === 'fill')).toHaveLength(2);
        const previewPts = preview.filter(({ kind }) => kind === 'area').map(({ from }) => from);
        expect(previewPts).toHaveLength(4);
        expect(preview).toHaveLength(6);
        const nearWidthPx = Math.hypot(previewPts[1][0] - previewPts[0][0], previewPts[1][1] - previewPts[0][1]);
        const farWidthPx = Math.hypot(previewPts[2][0] - previewPts[3][0], previewPts[2][1] - previewPts[3][1]);
        // In perspective on a tilted view, the farther edge is visibly narrower in screen pixels.
        expect(farWidthPx).toBeLessThan(nearWidthPx * 0.85);

        at('pointerup', [540, 340]);
        expect(rings).toHaveLength(1);
        const crsCorners = rings[0].slice(0, 4).map(([lon, lat]) => lonLatToCrs('EPSG:3857', lon, lat));
        const edge01 = [crsCorners[1][0] - crsCorners[0][0], crsCorners[1][1] - crsCorners[0][1]];
        const edge32 = [crsCorners[2][0] - crsCorners[3][0], crsCorners[2][1] - crsCorners[3][1]];
        const edge03 = [crsCorners[3][0] - crsCorners[0][0], crsCorners[3][1] - crsCorners[0][1]];
        // Opposite ground edges are equal and adjacent edges are perpendicular (90 degrees).
        expect(Math.hypot(edge01[0], edge01[1])).toBeCloseTo(Math.hypot(edge32[0], edge32[1]), 3);
        expect(edge01[0] * edge03[0] + edge01[1] * edge03[1]).toBeCloseTo(0, 3);
        drawn.destroy();
    });

    it('shows an arrow in progress with a head of 14 pixels at the pointer', () => {
        const { map } = mapAt();
        const { drawn, at } = drawer(map);
        drawn.setTool('arrow');
        at('pointerdown', [200, 300]);
        at('pointermove', [500, 300]);
        const [shaft, left, right, ...rest] = painted(map);
        expect([shaft, left, right].map(({ kind }) => kind)).toEqual(['arrow', 'arrow', 'arrow']);
        expect(rest).toHaveLength(0);
        expectAt([shaft.from, shaft.to, left.from, right.from], [[200, 300], [500, 300], [500, 300], [500, 300]]);
        for (const { to: [x, y] } of [left, right]) {
            expect(Math.hypot(x - 500, y - 300)).toBeCloseTo(14, 3);
            expect(x).toBeLessThan(490);
        }
        expect(left.to[1] - 300).toBeCloseTo(300 - right.to[1], 3);
    });

    it.each([['steelblue', '#4682b4', 1], ['hsl(120, 100%, 25%)', '#008000', 1], ['rgba(217, 95, 2, 0.5)', '#d95f02', 0.5], ['#f80', '#ff8800', 1], ['transparent', '#000000', 0]])(
        'paints outlines in the CSS color %s', (color, painting, opacity) => {
            const { map } = mapAt();
            const { drawn } = drawer(map);
            drawn.setBoundary([[200, 200], [600, 200], [600, 500]].map(([x, y]) => map.screenToLonLat(x, y)!), color);
            expect(new Set(painted(map).map(shape => `${shape.color} ${shape.alpha}`))).toEqual(new Set([`${painting} ${opacity}`]));
        });

    it('asks for its color only when it draws, and leaves the map alone when that fails', () => {
        const { map } = mapAt();
        const selection: { color: string } | null = null;
        const color = vi.fn(() => selection!.color);
        const drawn = new RegionDrawer(map, new FakeElement('div') as unknown as HTMLElement, { color });
        const pass = { setPipeline: vi.fn(), setVertexBuffer: vi.fn(), draw: vi.fn() };
        const painter = new DrawnShapes();
        painter.set(drawn, shapes);
        painter.render(map, pass as unknown as GPURenderPassEncoder, false);
        expect(color).not.toHaveBeenCalled();

        const report = vi.spyOn(console, 'error').mockImplementation(() => {});
        drawn.setBoundary([[200, 200], [600, 200], [600, 500]].map(([x, y]) => map.screenToLonLat(x, y)!));
        painter.render(map, pass as unknown as GPURenderPassEncoder, false);
        expect(report).toHaveBeenCalledOnce();
        expect(pass.draw).not.toHaveBeenCalled();
        report.mockRestore();
    });

    it('keeps shapes in place on a page that shows the canvas at half its size', () => {
        const { map } = mapAt(0, { width: WIDTH / 2, height: HEIGHT / 2 });
        const { drawn, click } = drawer(map);
        drawn.setTool('polygon');
        // The pointer is in the pixels of the page, and the canvas is drawn in those of its layout.
        for (const point of [[100, 100], [300, 100], [300, 250]] as XY[]) click(point);
        const markers = painted(map).filter(({ kind }) => kind === 'marker').map(({ from }) => from);
        expectAt(markers, [[200, 200], [600, 200], [600, 500]]);
    });
});

it('finishes exactly once with the same WGS84 ring as closing by hand and discards cancelled vertices', () => {
    const { map } = mapAt(-0.4);
    const { drawn, click } = drawer(map);
    const rings: [number, number][][] = [];
    drawn.events.on('region', ({ring}) => rings.push(ring));
    drawn.setTool('polygon');
    click([200, 250]);
    expect(drawn.finishPolygon()).toBe(false);
    expect(drawn.cancel()).toBe(true);
    const vertices: [number, number][] = [[260, 230], [440, 250], [460, 400]];
    vertices.forEach(click);
    expect(drawn.finishPolygon()).toBe(true);
    expect(drawn.finishPolygon()).toBe(false);
    vertices.forEach(click);
    click(vertices[0]);
    expect(rings).toHaveLength(2);
    expect(rings[0]).toEqual(rings[1]);
    expect(rings[0]).toEqual([...vertices, vertices[0]].map(p => map.screenToLonLat(...p)));
});

it('drops a second touch on polygons and keeps the first drag owner for flow endpoints', () => {
    const { map } = mapAt(-0.25);
    const { drawn, surface, click } = drawer(map);
    const touch = (type: string, pointerId: number, clientX: number, clientY: number) =>
        surface.listeners[type]({ pointerId, pointerType: 'touch', isPrimary: pointerId === 1, clientX, clientY, button: 0 });
    const ring = vi.fn();
    const flow = vi.fn();
    drawn.events.on('region', ring);
    drawn.events.on('arrow', flow);
    drawn.setTool('polygon');
    touch('pointerdown', 1, 150, 250);
    touch('pointerdown', 2, 550, 250);
    touch('pointerup', 2, 550, 250);
    touch('pointerup', 1, 150, 250);
    click([200, 210]);
    click([550, 250]);
    expect(drawn.finishPolygon()).toBe(false);
    click([550, 480]);
    touch('pointerdown', 1, 217, 210);
    touch('pointerup', 1, 217, 210);
    expect(ring).toHaveBeenCalledTimes(1);
    expect(ring.mock.calls[0][0].ring).toHaveLength(4);
    drawn.setTool('arrow');
    touch('pointerdown', 1, 200, 250);
    touch('pointerdown', 2, 480, 310);
    touch('pointerup', 2, 480, 310);
    touch('pointerup', 1, 500, 400);
    expect(flow).toHaveBeenCalledTimes(1);
    expect(flow.mock.calls[0][0]).toEqual({ from: map.screenToLonLat(200, 250), to: map.screenToLonLat(500, 400) });
    drawn.destroy();
});

it.each(['perspective', 'orthographic'] as const)('keeps the ground anchor during an off-center %s pinch', projection => {
    const { map, camera } = mapAt();
    camera.setProjection(projection);
    camera.update();
    const before = map.screenToLonLat(500, 360)!;
    camera.zoom(5 * (1 / 1.2 - 1), 500 / WIDTH, 1 - 360 / HEIGHT);
    camera.update();
    const after = map.lonLatToScreen(...before)!;
    expect(after[0]).toBeCloseTo(500, 2);
    expect(after[1]).toBeCloseTo(360, 2);
});
