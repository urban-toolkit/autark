import { EventEmitter, lonLatToCrs } from '@urban-toolkit/autk-core';
import type { Ring } from '@urban-toolkit/autk-core';
import type { Polygon } from 'geojson';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { MapSelectionDrawingOptions } from '../../../../src/api';
import { AutkMap } from '../../../../src/map';
import { MapCamera } from '../../../../src/map-camera';
import { StaticHeightSource } from '../../../../src/height-source';
import { TerrainMapRenderPath } from '../../../../src/map-terrain';
import { AutkMapUi, resolveMapUiConfig } from '../../../../src/map-ui';
import { SelectionOverlay } from '../../../../src/selection-overlay';
import { MapEvent } from '../../../../src/types-events';
import type { MapEventRecord, NamedSelectionEventData } from '../../../../src/types-events';

class FakeNode {
    id = '';
    className = '';
    textContent = '';
    type = '';
    title = '';
    disabled = false;
    style: Record<string, string> = {};
    attributes: Record<string, string> = {};
    children: FakeNode[] = [];
    parentNode: FakeNode | null = null;
    listeners: Record<string, ((event: unknown) => void)[]> = {};
    offsetLeft = 0;
    offsetTop = 0;
    offsetWidth = 220;
    offsetHeight = 64;
    clientWidth = 800;
    clientHeight = 600;
    private _html = '';

    constructor(readonly tag: string) {}

    get innerHTML(): string {
        return this._html;
    }

    /** Drops the children, as a browser does. It keeps the markup as text, without parsing it. */
    set innerHTML(html: string) {
        this.replaceChildren();
        this._html = html;
    }

    setAttribute(name: string, value: string): void {
        this.attributes[name] = value;
        if (name === 'class') this.className = value;
        if (name === 'id') this.id = value;
    }

    getAttribute(name: string): string | null {
        return this.attributes[name] ?? null;
    }

    appendChild(child: FakeNode): FakeNode {
        child.parentNode = this;
        this.children.push(child);
        return child;
    }

    append(...nodes: FakeNode[]): void {
        for (const node of nodes) this.appendChild(node);
    }

    replaceChildren(...nodes: FakeNode[]): void {
        this.children = [];
        this.append(...nodes);
    }

    remove(): void {
        if (!this.parentNode) return;
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
    }

    querySelector(selector: string): FakeNode | null {
        if (selector.startsWith('#')) {
            const targetId = selector.slice(1);
            for (const child of this.children) {
                if (child.id === targetId) return child;
                const nested = child.querySelector(selector);
                if (nested) return nested;
            }
        }
        return null;
    }

    addEventListener(type: string, listener: (event: unknown) => void): void {
        this.listeners[type] ??= [];
        this.listeners[type].push(listener);
    }

    removeEventListener(type: string, listener: (event: unknown) => void): void {
        const list = this.listeners[type];
        if (!list) return;
        const idx = list.indexOf(listener);
        if (idx >= 0) list.splice(idx, 1);
    }

    dispatch(type: string, event: Record<string, unknown> = {}): void {
        for (const fn of this.listeners[type] ?? []) fn(event);
    }

    getBoundingClientRect() {
        return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
    }

    setPointerCapture(): void {}
    hasPointerCapture(): boolean { return true; }
    releasePointerCapture(): void {}
    focus(): void {}
}

function createFakeMap(showUi?: boolean | { menu?: boolean; legend?: boolean; selection?: boolean }, selectionColor?: string,
    selectionDrawing?: MapSelectionDrawingOptions) {
    const parent = new FakeNode('div');
    const canvas = new FakeNode('canvas');
    parent.appendChild(canvas);
    Object.assign(canvas, {
        parentElement: parent,
        dispatchEvent: vi.fn(),
    });
    const map = new AutkMap(canvas as unknown as HTMLCanvasElement, { crs: 'EPSG:3857', showUi, selectionColor, selectionDrawing });
    const camera = map.camera as MapCamera;
    camera.resize(800, 600);
    camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 5000]);
    camera.update();
    const origin = lonLatToCrs('EPSG:3857', -73.985, 40.758);
    map.layerManager.initializeOrigin({ type: 'FeatureCollection', features: [], bbox: [origin[0], origin[1], origin[0], origin[1]] });
    return { map, parent, canvas };
}

beforeEach(() => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', {
        createElement: (tag: string) => new FakeNode(tag),
        createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    });
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { cb(); return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('MapUiConfig and AutkMap.updateUi', () => {
    it('keeps selection hidden by default for showUi: true and defaults omitted object keys to false', () => {
        expect(resolveMapUiConfig(undefined)).toEqual({ menu: true, legend: true, selection: false, selectionFlow: false });
        expect(resolveMapUiConfig(true)).toEqual({ menu: true, legend: true, selection: false, selectionFlow: false });
        expect(resolveMapUiConfig(false)).toEqual({ menu: false, legend: false, selection: false, selectionFlow: false });
        expect(resolveMapUiConfig({ selection: true })).toEqual({ menu: false, legend: false, selection: true, selectionFlow: true });
        expect(resolveMapUiConfig({ selection: true, selectionFlow: false })).toEqual({ menu: false, legend: false, selection: true, selectionFlow: false });
        expect(resolveMapUiConfig({ menu: true, selection: true })).toEqual({ menu: true, legend: false, selection: true, selectionFlow: true });
        expect(resolveMapUiConfig({ legend: true })).toEqual({ menu: false, legend: true, selection: false, selectionFlow: false });
    });

    it('individually toggles hamburger menu, legend, and selection editor at runtime via updateUi()', () => {
        const { map, parent } = createFakeMap({ selection: true });
        expect(map.uiConfig).toEqual({ menu: false, legend: false, selection: true, selectionFlow: true });
        expect(map.showUi).toBe(true);

        // Simulate initialized UI state
        (map as unknown as { _isInitialized: boolean })._isInitialized = true;
        map.ui.applyConfig(map.uiConfig);

        const hasPanel = (prefix: string) => parent.children.find((n) => n.id.startsWith(prefix));
        expect(hasPanel('autkMapUi')).toBeUndefined();
        expect(hasPanel('autkMapLegend')).toBeUndefined();
        expect(hasPanel('autkMapSelectionUi')?.style.display).toBe('flex');

        // Enable hamburger menu only alongside selection
        map.updateUi({ menu: true });
        expect(map.uiConfig).toEqual({ menu: true, legend: false, selection: true, selectionFlow: true });
        expect(hasPanel('autkMapUi')?.style.display).toBe('flex');
        expect(hasPanel('autkMapLegend')).toBeUndefined();

        // Toggle selectionFlow independently while selection remains enabled
        map.updateUi({ selectionFlow: false });
        expect(map.uiConfig).toEqual({ menu: true, legend: false, selection: true, selectionFlow: false });

        // Hide selection panel and verify active tool resets to 'none'
        map.setSelectionTool('move');
        expect(map.selectionTool).toBe('move');
        map.updateUi({ selection: false });
        expect(map.selectionTool).toBe('none');
        expect(hasPanel('autkMapSelectionUi')?.style.display).toBe('none');

        // Hide all controls
        map.updateUi(false);
        expect(map.showUi).toBe(false);
        expect(map.uiConfig).toEqual({ menu: false, legend: false, selection: false, selectionFlow: false });
        expect(hasPanel('autkMapUi')?.style.display).toBe('none');

        // Restore default true (menu + legend, selection still hidden)
        map.updateUi(true);
        expect(map.uiConfig).toEqual({ menu: true, legend: true, selection: false, selectionFlow: false });
        expect(hasPanel('autkMapUi')?.style.display).toBe('flex');
        expect(hasPanel('autkMapLegend')).toBeDefined();
        expect(hasPanel('autkMapSelectionUi')?.style.display).toBe('none');

        // Opening the hamburger menu populates the scoped layer list section.
        const fakeLayer = {
            layerInfo: { id: 'buildings', typeLayer: 'buildings' },
            layerRenderInfo: { isSkip: false, isClick: false, isColorMap: false },
            supportsColorMap: true,
            supportsHighlight: true,
        };
        (map.layerManager as unknown as { _layers: unknown[] })._layers = [fakeLayer];
        const menuIcon = hasPanel('autkMapUi')!;
        const subMenu = hasPanel('autkMapSubMenu')!;
        menuIcon.dispatch('click', { stopPropagation: vi.fn() });
        expect(subMenu.style.visibility).toBe('visible');
        const layerListSection = subMenu.children.find((child) => child.id.startsWith('layerListSection-'))!;
        expect(layerListSection.children).toHaveLength(1);
    });
});

describe('selections and the layer menu', () => {
    const modes = ['Interaction only', 'Hover', 'Click', 'Hover + Click'];
    /** The first polygon, or the first tile, as its layer counts them. */
    const first = [{ z: 19, x: 0, y: 0 }];

    /** A map with its menu open over a polygon layer and two tile layers, and the CLICK events it sends. */
    function openMenu() {
        const { map, parent } = createFakeMap({ menu: true });
        map.ui.applyConfig(map.uiConfig);
        const { layerManager } = map;
        // The map creates the layer without its GPU pipeline.
        (map as unknown as { createLayer: typeof layerManager.addLayer }).createLayer = (...layer) => layerManager.addLayer(...layer);
        const [x, y] = layerManager.origin;
        const geometry: Polygon = { type: 'Polygon', coordinates: [[[x, y], [x + 90, y], [x, y + 90], [x, y]]] };
        map.loadCollection('parks', { collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry }] }, type: 'polygons' });
        for (const id of ['photo', 'streets']) {
            layerManager.addTileLayer({ id, typeLayer: 'tiles' }, { opacity: 1, colormap: {} as never },
                { source: { urlTemplate: 'https://tiles.example/{z}/{x}/{y}', attribution: '© Example', maxZoom: 19 } });
        }
        parent.children.find(({ id }) => id.startsWith('autkMapUi'))!.dispatch('click', { stopPropagation: vi.fn() });
        const events: unknown[] = [];
        map.events.on(MapEvent.CLICK, event => events.push(event));
        const find = (node: FakeNode, label: string): FakeNode | undefined => node.attributes['aria-label']?.startsWith(label)
            ? node : node.children.map(child => find(child, label)).find(Boolean);
        return {
            map, events,
            /** Selects the first feature of a layer by its session ID, or its first tile. */
            selectFirst: (id: string) => map.setSelection(id, id === 'parks' ? map.getFeatureIds(id) : first),
            selectionOf: (id: string) => layerManager.searchByLayerId(id)!.hasSelection,
            /** Clicks a layer's button until the menu shows a mode for it. */
            switchTo(id: string, mode: string): void {
                for (let clicks = 0; !find(parent, `${id}: ${mode}. `); clicks++) {
                    if (clicks === modes.length) throw new Error(`The menu does not offer ${mode} for ${id}.`);
                    find(parent, `${id}: `)!.dispatch('click');
                }
            },
        };
    }

    it.each(['parks', 'photo'])('says that the selection of %s is empty when the menu takes Click away', (id) => {
        const { events, selectFirst, selectionOf, switchTo } = openMenu();
        switchTo(id, 'Click');
        selectFirst(id);
        switchTo(id, 'Hover + Click');
        expect(selectionOf(id)).toBe(true);
        expect(events).toEqual([]);

        switchTo(id, 'Interaction only');
        expect(selectionOf(id)).toBe(false);
        expect(events).toEqual([{
            kind: id === 'parks' ? 'feature' : 'tile', layerId: id, hit: null,
            selection: id === 'parks' ? [] : expect.objectContaining({ size: 0 }),
        }]);
    });

    it('says so too when a control of the application takes Click away', () => {
        const { map, events, selectFirst, selectionOf } = openMenu();
        map.controls.layers.setInteraction('photo', false, true);
        selectFirst('photo');
        expect(events).toEqual([]);
        map.controls.layers.setInteraction('photo', true, false);
        expect(selectionOf('photo')).toBe(false);
        expect(events).toEqual([{ kind: 'tile', layerId: 'photo', selection: expect.objectContaining({ size: 0 }), hit: null }]);
    });

    it('says so for the layer that gives up Click to another one', () => {
        const { map, events, selectFirst, selectionOf, switchTo } = openMenu();
        switchTo('parks', 'Click');
        selectFirst('parks');
        switchTo('photo', 'Click');
        expect(map.activeClickLayer?.layerInfo.id).toBe('photo');
        expect(selectionOf('parks')).toBe(false);
        expect(events).toEqual([{ kind: 'feature', layerId: 'parks', selection: [], hit: null }]);
    });

    it('leaves alone what code selected on layers without Click', () => {
        const { events, selectFirst, selectionOf, switchTo } = openMenu();
        selectFirst('parks');
        switchTo('photo', 'Click');
        switchTo('photo', 'Interaction only');
        expect(selectionOf('parks')).toBe(true);
        expect(events).toEqual([]);
    });

    it('sends one event, whatever else a listener clears when it comes', () => {
        const { map, events, selectFirst, selectionOf, switchTo } = openMenu();
        switchTo('parks', 'Click');
        selectFirst('parks');
        selectFirst('streets');
        map.events.on(MapEvent.CLICK, () => map.setSelection('streets', []));
        switchTo('photo', 'Click');
        expect(selectionOf('streets')).toBe(false);
        expect(events).toEqual([{ kind: 'feature', layerId: 'parks', selection: [], hit: null }]);
    });

    it('keeps the legend of the data when a basemap gets Click', () => {
        const { map, switchTo } = openMenu();
        switchTo('parks', 'Click');
        expect(map.ui.activeLayer?.layerInfo.id).toBe('parks');
        switchTo('photo', 'Click');
        expect(map.activeClickLayer?.layerInfo.id).toBe('photo');
        expect(map.ui.activeLayer?.layerInfo.id).toBe('parks');
    });

    it('sends nothing for layers that had no selection', () => {
        const { events, switchTo } = openMenu();
        switchTo('photo', 'Click');
        switchTo('streets', 'Click');
        switchTo('streets', 'Interaction only');
        expect(events).toEqual([]);
    });

    it('sends nothing when code clears a selection', () => {
        const { map, events, selectFirst, selectionOf, switchTo } = openMenu();
        switchTo('photo', 'Click');
        selectFirst('photo');
        map.updateRenderInfo('photo', { isClick: false });
        expect(selectionOf('photo')).toBe(false);
        map.updateRenderInfo('photo', { isClick: true });
        selectFirst('photo');
        map.updateRenderInfo('parks', { isClick: true });
        expect(selectionOf('photo')).toBe(false);
        expect(events).toEqual([]);
    });
});

describe('AutkMap multi-selection lifecycle and SelectionOverlay editing', () => {
    it('creates, switches, and removes named selections and emits MapEvent.NAMED_SELECTION', () => {
        const { map } = createFakeMap({ selection: true });
        const events: NamedSelectionEventData[] = [];
        map.events.on(MapEvent.NAMED_SELECTION, (payload) => events.push(payload));

        const a = map.createNamedSelection();
        const b = map.createNamedSelection();
        expect(a.name).toBe('Selection A');
        expect(b.name).toBe('Selection B');
        expect(a.color).not.toBe(b.color);
        expect(map.activeNamedSelection).toBe(b);
        expect(map.namedSelections).toEqual([a, b]);

        map.setActiveNamedSelection(a);
        expect(map.activeNamedSelection).toBe(a);

        // Editing a selection forwards through MapEvent.NAMED_SELECTION
        const ring: Ring = [[-73.99, 40.75], [-73.98, 40.75], [-73.98, 40.76], [-73.99, 40.76], [-73.99, 40.75]];
        a.addPlace({ kind: 'region', ring });
        expect(events[events.length - 1].changed).toBe(a);

        // Deleting active selection falls back to remaining selection
        expect(map.removeNamedSelection(a)).toBe(true);
        expect(map.activeNamedSelection).toBe(b);
        expect(map.namedSelections).toEqual([b]);

        expect(map.removeNamedSelection(b)).toBe(true);
        expect(map.activeNamedSelection).toBeNull();
        expect(map.namedSelections).toEqual([]);
    });

    it('moves a region across separate polygon and flow selections and cascades delete cleanly via canvas hit-testing', () => {
        const { map, parent, canvas } = createFakeMap({ selection: true });
        (map as unknown as { _isInitialized: boolean })._isInitialized = true;
        map.ui.applyConfig(map.uiConfig);

        const panel = parent.children.find((n) => n.id.startsWith('autkMapSelectionUi'))!;
        // Two vertical stacks only: Draw (Arrow, Polygon, Rectangle) and Edit (Move, Undo, Delete).
        expect(panel.children).toHaveLength(2);
        expect(panel.children[0].children).toHaveLength(3);
        expect(panel.children[1].children).toHaveLength(3);

        const selA = map.createNamedSelection('Midtown', '#126a82');
        const selB = map.createNamedSelection('Lower Manhattan', '#ad501f');
        const flowSel = map.createNamedSelection('Midtown → Lower', '#6d28d9');

        const originRing: Ring = [[-73.992, 40.754], [-73.982, 40.754], [-73.982, 40.762], [-73.992, 40.762], [-73.992, 40.754]];
        const destRing: Ring = [[-73.988, 40.745], [-73.978, 40.745], [-73.978, 40.752], [-73.988, 40.752], [-73.988, 40.745]];
        selA.addPlace({ kind: 'region', ring: originRing });
        selB.addPlace({ kind: 'region', ring: destRing });
        flowSel.addFlow({
            from: { kind: 'region', ring: originRing },
            to: { kind: 'region', ring: destRing },
            a: [-73.987, 40.758],
            b: [-73.983, 40.748],
        });

        // Regions and arrows are rendered in WebGPU: no element over the canvas draws them.
        const tags = (node: FakeNode): string[] => [node.tag, ...node.children.flatMap(tags)];
        expect(tags(parent).filter(tag => ['svg', 'g', 'polygon', 'polyline'].includes(tag))).toEqual([]);

        // Route events through MouseEvents (document capture phase), matching real browser delivery.
        const mouse = (map as unknown as {
            _mouseEvents: {
                pointerDown(e: PointerEvent): void;
                pointerMove(e: PointerEvent): void;
                pointerUp(e: PointerEvent): void;
            };
        })._mouseEvents;
        const makePointerEvent = (overrides: Record<string, unknown>) => ({
            type: 'pointerdown',
            target: canvas,
            button: 0,
            buttons: 1,
            pointerId: 1,
            pointerType: 'mouse',
            shiftKey: false,
            stopPropagation: vi.fn(),
            preventDefault: vi.fn(),
            ...overrides,
        }) as unknown as PointerEvent;

        // Switch to move tool; clicking empty map passes through to MouseEvents (not consumed by selection editor).
        map.setSelectionTool('move');
        expect(map.handleSelectionPointerDown(makePointerEvent({ clientX: 10, clientY: 10 }))).toBe(false);

        // Dragging inside selA via MouseEvents moves selA and its connected flow arrow anchor without panning camera.
        const startPt = map.lonLatToScreen(-73.987, 40.758)!;
        const endPt = [startPt[0] + 40, startPt[1] - 20];
        const expectedStart = map.screenToLonLat(startPt[0], startPt[1])!;
        const expectedEnd = map.screenToLonLat(endPt[0], endPt[1])!;
        const eyeBefore = [...map.camera.getEye()];

        mouse.pointerDown(makePointerEvent({ pointerType: 'touch', clientX: startPt[0], clientY: startPt[1] }));
        // A second finger on empty map must neither take over nor pan.
        const second = { pointerId: 2, pointerType: 'touch' };
        mouse.pointerDown(makePointerEvent({ ...second, clientX: 10, clientY: 10 }));
        mouse.pointerMove(makePointerEvent({ ...second, type: 'pointermove', clientX: 90, clientY: 60 }));
        mouse.pointerMove(makePointerEvent({ type: 'pointermove', pointerType: 'touch', clientX: endPt[0], clientY: endPt[1] }));
        mouse.pointerUp(makePointerEvent({ type: 'pointerup', pointerType: 'touch', clientX: endPt[0], clientY: endPt[1] }));
        mouse.pointerUp(makePointerEvent({ ...second, type: 'pointerup', clientX: 90, clientY: 60 }));

        // Camera did not pan while dragging the region.
        expect(map.camera.getEye()).toEqual(eyeBefore);

        const movedPlace = selA.places[0];
        expect(movedPlace.kind).toBe('region');
        if (movedPlace.kind === 'region') {
            expect(movedPlace.ring[0][0]).toBeCloseTo(originRing[0][0] + (expectedEnd[0] - expectedStart[0]), 5);
            expect(movedPlace.ring[0][1]).toBeCloseTo(originRing[0][1] + (expectedEnd[1] - expectedStart[1]), 5);
        }
        expect(flowSel.flows[0].a[0]).toBeCloseTo(-73.987 + (expectedEnd[0] - expectedStart[0]), 5);

        // Switch to delete tool and click inside moved selA (near its corner, away from the arrow): cascades flow deletion.
        map.setSelectionTool('delete');
        const movedA = selA.places[0];
        const deleteAPt = movedA.kind === 'region'
            ? map.lonLatToScreen(movedA.ring[0][0] + 0.001, movedA.ring[0][1] + 0.001)!
            : [0, 0];
        mouse.pointerDown(makePointerEvent({ clientX: deleteAPt[0], clientY: deleteAPt[1] }));
        expect(map.namedSelections).toEqual([selB]);

        // Delete remaining polygon selection -> map has no selections left and exits delete mode.
        const deleteBPt = map.lonLatToScreen(-73.983, 40.748)!;
        mouse.pointerDown(makePointerEvent({ clientX: deleteBPt[0], clientY: deleteBPt[1] }));
        expect(map.namedSelections).toEqual([]);
        expect(map.selectionTool).toBe('none');
    });

    it('deletes the flow arrow under the pointer, not the region below it, when the arrow starts behind the camera', () => {
        const { map } = createFakeMap({ selection: true });
        (map as unknown as { _isInitialized: boolean })._isInitialized = true;
        const camera = map.camera as MapCamera;
        camera.resetCamera([0, 0, 1], [0, 0, 0], [0, -2000, 900]);
        camera.update();
        // The arrow comes from below the picture up to its middle, and starts far behind the camera.
        const tip = map.screenToLonLat(400, 300)!, below = map.screenToLonLat(400, 400)!;
        const start: [number, number] = [tip[0] + (below[0] - tip[0]) * 40, tip[1] + (below[1] - tip[1]) * 40];
        expect(map.lonLatToScreen(...start)).toBeNull();
        const region = (points: [number, number][]) => ({
            kind: 'region' as const, ring: [...points, points[0]].map(([x, y]) => map.screenToLonLat(x, y)!),
        });
        const to = region([[300, 250], [500, 250], [500, 450], [300, 450]]);
        const area = map.createNamedSelection('Destination');
        area.addPlace(to);
        const trips = map.createNamedSelection('Trips');
        trips.addFlow({ from: region([[300, 500], [400, 500], [400, 550]]), to, a: start, b: tip });
        trips.addPlace(region([[10, 10], [40, 10], [40, 40]]));
        map.setSelectionTool('delete');
        for (const y of [350, 440]) {
            const flow = { from: trips.flows[0].from, to, a: start, b: tip };
            expect(map.handleSelectionPointerDown({
                button: 0, clientX: 402, clientY: y, stopPropagation: vi.fn(), preventDefault: vi.fn(),
            } as unknown as PointerEvent)).toBe(true);
            expect(trips.flows).toHaveLength(0);
            expect(area.places).toHaveLength(1);
            trips.addFlow(flow);
        }
    });

    it.each(['perspective', 'orthographic'] as const)('round trips elevated terrain in a tilted %s view', projection => {
        const { map } = createFakeMap({ selection: true });
        const camera = map.camera as MapCamera;
        // Tilt the camera so elevation changes shift screen projection dramatically.
        camera.resetCamera([0, 0, 1], [0, 0, 0], [0, -3500, 2200]);
        camera.setProjection(projection);
        camera.update();

        const flatScreen = map.lonLatToScreen(-73.985, 40.758)!;

        // Attach a 400-unit elevated terrain plateau centered on the origin.
        const width = 4;
        const height = 4;
        const elevation = 400;
        const source = new StaticHeightSource({
            width,
            height,
            originX: -2000,
            originY: -2000,
            cellSizeX: 4000 / (width - 1),
            cellSizeY: 4000 / (height - 1),
            bounds: [-2000, -2000, 2000, 2000],
            minHeight: elevation,
            maxHeight: elevation,
            data: new Float32Array(width * height).fill(elevation),
        });
        const terrainProto = Object.create(TerrainMapRenderPath.prototype) as TerrainMapRenderPath;
        Object.assign(terrainProto, { heightSource: source });
        (map as unknown as { _terrainRenderPath: TerrainMapRenderPath | null })._terrainRenderPath = terrainProto;

        expect(map.hasTerrain).toBe(true);
        const terrainScreen = map.lonLatToScreen(-73.985, 40.758)!;
        // Elevated terrain point must project higher up on screen (smaller Y) than flat z = 0.
        expect(terrainScreen[1]).toBeLessThan(flatScreen[1] - 20);

        // Raycasting back from the projected terrain pixel recovers the exact lon/lat on the plateau.
        const roundTrip = map.screenToLonLat(terrainScreen[0], terrainScreen[1])!;
        expect(roundTrip[0]).toBeCloseTo(-73.985, 4);
        expect(roundTrip[1]).toBeCloseTo(40.758, 4);
    });

    it('uses the fixed selection color for previews and consecutive committed regions', () => {
        const { map } = createFakeMap({ selection: true }, '#126a82');
        (map as unknown as { _isInitialized: boolean })._isInitialized = true;
        const seed = map.createNamedSelection();
        const overlay = (map as unknown as { _selectionOverlay: {
            _previewColor(): string;
            handleDrawnRegion(ring: Ring): void;
        } })._selectionOverlay;
        const ring: Ring = [[-73.99, 40.75], [-73.98, 40.75], [-73.98, 40.76], [-73.99, 40.75]];
        expect(seed.color).toBe('#126a82');
        for (let i = 0; i < 3; i++) {
            expect(overlay._previewColor()).toBe('#126a82');
            overlay.handleDrawnRegion(ring);
            expect(map.activeNamedSelection?.color).toBe('#126a82');
        }
        expect(map.namedSelections).toHaveLength(4);
        expect(map.createNamedSelection('Explicit', '#ff0000').color).toBe('#ff0000');
    });

    it('routes the native drawing tools to app handlers without creating a second selection', () => {
        const onRegion = vi.fn();
        const onArrow = vi.fn();
        const { map } = createFakeMap({ selection: true }, undefined, { onRegion, onArrow });
        (map as unknown as { _isInitialized: boolean })._isInitialized = true;
        map.setSelectionTool('rectangle');
        const { _selectionOverlay: overlay } = map as unknown as {
            _selectionOverlay: {
                handleDrawnRegion(ring: Ring): void;
                handleDrawnArrow(from: [number, number], to: [number, number]): void;
            };
        };
        const ring: Ring = [[-74, 40], [-73, 40], [-73, 41], [-74, 41], [-74, 40]];
        overlay.handleDrawnRegion(ring);
        overlay.handleDrawnArrow([-74, 40], [-73, 41]);
        expect(onRegion).toHaveBeenCalledWith(ring);
        expect(onArrow).toHaveBeenCalledWith([-74, 40], [-73, 41]);
        expect(map.namedSelections).toHaveLength(0);
    });

    it('creates one selection per drawn polygon, connects arrows across polygons, and supports undo', () => {
        const { map, parent } = createFakeMap({ selection: true });
        (map as unknown as { _isInitialized: boolean })._isInitialized = true;
        map.ui.applyConfig(map.uiConfig);
        const overlay = new SelectionOverlay(map, parent as unknown as HTMLElement);

        const ringA: Ring = [[-73.992, 40.754], [-73.982, 40.754], [-73.982, 40.762], [-73.992, 40.762], [-73.992, 40.754]];
        const ringB: Ring = [[-73.988, 40.745], [-73.978, 40.745], [-73.978, 40.752], [-73.988, 40.752], [-73.988, 40.745]];
        const internal = overlay as unknown as {
            handleDrawnRegion(ring: Ring): void;
            handleDrawnArrow(from: [number, number], to: [number, number]): void;
        };

        internal.handleDrawnRegion(ringA);
        internal.handleDrawnRegion(ringB);
        expect(map.namedSelections).toHaveLength(2);
        expect(map.namedSelections[0].color).not.toBe(map.namedSelections[1].color);

        // Draw arrow connecting polygon A to polygon B -> creates a third flow selection
        internal.handleDrawnArrow([-73.987, 40.758], [-73.983, 40.748]);
        expect(map.namedSelections).toHaveLength(3);
        expect(map.namedSelections[2].flows).toHaveLength(1);
        expect(map.namedSelections[2].places).toHaveLength(0);

        // Click Undo button in Edit stack: removes flow selection first, then polygon B
        const panel = parent.children.find((n) => n.id.startsWith('autkMapSelectionUi'))!;
        const undoBtn = () => panel.children[1].children[1];
        undoBtn().dispatch('click', { stopPropagation: vi.fn() });
        expect(map.namedSelections).toHaveLength(2);
        undoBtn().dispatch('click', { stopPropagation: vi.fn() });
        expect(map.namedSelections).toHaveLength(1);

        overlay.destroy();
    });

    it('keeps AutkMapUi and EventEmitter cleanly typed for NAMED_SELECTION', () => {
        const events = new EventEmitter<MapEventRecord>();
        let received = 0;
        events.on(MapEvent.NAMED_SELECTION, ({ selections }) => { received = selections.length; });
        events.emit(MapEvent.NAMED_SELECTION, { active: null, selections: [], changed: null });
        expect(received).toBe(0);
        expect(typeof AutkMapUi).toBe('function');
    });
});
