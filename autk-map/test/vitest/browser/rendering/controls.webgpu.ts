import { expect, test, vi } from 'vitest';
import type { Ring } from '@urban-toolkit/autk-core';
import { mapCase, type Scene } from '../../../fixtures/map-scene';

test('layer controls expose order, visibility and independent interactions with native UI disabled', mapCase(async ({ map }) => {
    const { layers, legend } = map.controls;
    const states = vi.fn();
    const unsubscribe = layers.subscribe(states);
    for (const id of ['one', 'two']) {
        map.loadCollection(id, { type: 'points', property: 'value', collection: {
            type: 'FeatureCollection', features: [1, 2].map(value => ({
                type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [500 + value, 1000] },
                properties: { value },
            })),
        } });
    }
    layers.setOrder(['two', 'one']);
    expect(layers.getState().map(item => item.id)).toEqual(['two', 'one']);
    layers.setVisible('one', false);
    expect(map.getLayerOrder()).toEqual(['two']);
    expect(layers.getState()[1].visible).toBe(false);
    layers.setVisible('one', true);
    layers.setInteraction('two', true, true);
    expect(layers.getState()[0]).toMatchObject({ click: true, hover: true });
    layers.setInteraction('two', true, false);
    expect(layers.getState()[0]).toMatchObject({ click: false, hover: true });
    layers.toggleLegend('one');
    expect(legend.getState()?.title).toBe('one');
    expect(() => legend.select('missing')).toThrow(RangeError);
    expect(legend.getState()?.title).toBe('one');
    expect(states).toHaveBeenCalled();
    unsubscribe();
    states.mockClear();
    map.removeLayer('one');
    expect(legend.getState()).toBeNull();
    expect(states).not.toHaveBeenCalled();
}));

function connectedRegions(map: Scene['map']) {
    map.setView({ center: { longitude: 0, latitude: 0 }, zoom: 16 });
    map.camera.update();
    const region = (x: number) => ({
        kind: 'region' as const,
        ring: [[x, 48], [x + 24, 48], [x + 24, 80], [x, 80], [x, 48]]
            .map(([px, py]) => map.screenToLonLat(px, py)!),
    });
    const from = region(8), to = region(96);
    map.createNamedSelection('First').addPlace(from);
    const second = map.createNamedSelection('Second');
    second.addPlace(to);
    map.createNamedSelection('Connection', '#0000ff').addFlow({
        from, to, a: map.screenToLonLat(20, 64)!, b: map.screenToLonLat(108, 64)!,
    });
    return second;
}

test('deleting a flow preserves its endpoint regions', mapCase(async ({ map, canvas, frame, rgba }) => {
    connectedRegions(map);
    /** The canvas's color halfway between the two regions, where the arrow passes. */
    const halfway = async () => rgba(await frame(), 64, 64);
    const bare = rgba(await frame(), 64, 20);
    map.controls.selection.toggle('delete');
    await new Promise(resolve => requestAnimationFrame(resolve));
    const { left, top } = canvas.getBoundingClientRect();
    function pointer(type: string, x: number) {
        canvas.dispatchEvent(new PointerEvent(type, {
            clientX: left + x, clientY: top + 64, pointerType: 'mouse', bubbles: true,
        }));
    }
    const [red, , blue] = await halfway();
    expect(blue - red).toBeGreaterThan(200);
    pointer('pointermove', 20);
    expect(canvas.style.cursor).toBe('pointer');
    pointer('pointermove', 64);
    pointer('pointerleave', 64);
    expect(canvas.style.cursor).toBe('');
    pointer('pointermove', 64);
    const [hoveredRed, , hoveredBlue] = await halfway();
    expect(hoveredRed - hoveredBlue).toBeGreaterThan(150);
    pointer('pointerdown', 64);
    expect(map.namedSelections.map(s => s.name)).toEqual(['First', 'Second']);
    expect(map.namedSelections.every(s => s.places.length === 1)).toBe(true);
    expect(await halfway()).toEqual(bare);
}));

test('undo removes dependent flows and exits edit mode after the last region', mapCase(async ({ map }) => {
    const { selection } = map.controls;
    const second = connectedRegions(map);
    map.setActiveNamedSelection(second);
    selection.toggle('delete');
    selection.undo();
    expect(map.namedSelections.map(s => s.name)).toEqual(['First']);
    expect(selection.getState()).toMatchObject({ hasRegions: true, hasItems: true, tool: 'delete' });
    selection.undo();
    expect(selection.getState()).toMatchObject({ hasRegions: false, hasItems: false, tool: 'none' });
}));

test('canceling a drag preserves geometry and ignores Escape in editable fields', mapCase(async ({ map, canvas }) => {
    map.setView({ center: { longitude: 0, latitude: 0 }, zoom: 16 });
    map.camera.update();
    const ring: Ring = [[30, 30], [98, 30], [98, 98], [30, 98], [30, 30]]
        .map(([x, y]) => map.screenToLonLat(x, y)!);
    const selection = map.createNamedSelection('Original');
    selection.addPlace({ kind: 'region', ring });
    const before = structuredClone(selection.places);
    map.controls.selection.toggle('move');
    // Synthetic events do not register active pointer IDs with the browser.
    vi.spyOn(canvas, 'setPointerCapture').mockImplementation(() => {});
    const { left, top } = canvas.getBoundingClientRect();
    const pointer = (type: string, x: number, pointerId = 3) => canvas.dispatchEvent(new PointerEvent(type, {
        pointerId, pointerType: 'mouse', bubbles: true, cancelable: true, clientX: left + x, clientY: top + 64,
    }));
    const escape = (target: EventTarget) => target.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true, cancelable: true, key: 'Escape',
    }));
    const input = document.body.appendChild(document.createElement('input'));
    try {
        pointer('pointerdown', 64);
        pointer('pointermove', 80);
        expect(escape(input)).toBe(true);
        expect(escape(canvas)).toBe(false);
        pointer('pointerup', 80);
        expect(selection.places).toEqual(before);
        pointer('pointerdown', 64);
        pointer('pointermove', 84);
        pointer('pointercancel', 84);
        expect(escape(canvas)).toBe(true);
        expect(selection.places).toEqual(before);
        pointer('pointerdown', 64);
        pointer('pointermove', 84);
        pointer('pointercancel', 84, 4);
        pointer('pointerup', 84);
        expect(selection.places).not.toEqual(before);
    } finally {
        input.remove();
        vi.restoreAllMocks();
    }
}));
