import { describe, expect, it, vi } from 'vitest';
import { MouseEvents } from '../../../../src/events-mouse';

function setup(scale: number, pickOn?: 'click' | 'double-click') {
    // A 200 × 100 canvas under a scaled, translated ancestor.
    const canvas = {
        focus: vi.fn(),
        getBoundingClientRect: () => ({ left: 110, top: 70, width: 200 * scale, height: 100 * scale }),
    };
    const layerRenderInfo = { isClick: true, pickedComps: undefined as number[] | undefined };
    const map = {
        canvas,
        renderer: { canvas, cssWidth: 200, cssHeight: 100 },
        activeClickLayer: { layerRenderInfo },
        selectionTool: 'none',
        camera: { zoom: vi.fn(), translate: vi.fn() },
        requestPickingFrame: vi.fn(),
        emitCameraEvent: vi.fn(),
    };
    const mouse = new MouseEvents(map as never, pickOn);
    const event = {
        target: canvas, button: 0, buttons: 1, pointerType: 'mouse', pointerId: 1,
        clientX: 110 + 40 * scale, clientY: 70 + 30 * scale,
        preventDefault: vi.fn(), stopPropagation: vi.fn(),
    };
    return { mouse, map, event, layerRenderInfo };
}

describe.each([0.5, 1, 2])('pointer coordinates at CSS scale %s', (scale) => {
    it('anchors wheel zoom at an off-center pointer', () => {
        const { mouse, map, event } = setup(scale);
        mouse.mouseWheel({ ...event, deltaY: 100 } as unknown as WheelEvent);
        expect(map.camera.zoom).toHaveBeenCalledWith(1, 0.2, 0.7);
    });

    it('picks at the same canvas-local CSS position on double click', () => {
        const { mouse, event, layerRenderInfo } = setup(scale);
        mouse.mouseDoubleClick(event as unknown as MouseEvent);
        expect(layerRenderInfo.pickedComps).toEqual([40, 30]);
    });

    it('pans by the same fraction of the canvas for the same local drag', () => {
        const { mouse, map, event } = setup(scale);
        mouse.pointerDown(event as unknown as PointerEvent);
        mouse.pointerMove({ ...event, clientX: event.clientX + 20 * scale, clientY: event.clientY + 10 * scale } as unknown as PointerEvent);
        mouse.pointerUp({ ...event, clientX: event.clientX + 20 * scale, clientY: event.clientY + 10 * scale } as unknown as PointerEvent);
        expect(map.camera.translate).toHaveBeenCalledWith(-0.1, 0.1);
        expect(map.emitCameraEvent).toHaveBeenCalledWith('start', 'pointer');
        expect(map.emitCameraEvent).toHaveBeenCalledWith('move', 'pointer');
        expect(map.emitCameraEvent).toHaveBeenCalledWith('end', 'pointer');
    });
});

describe('single-click picking', () => {
    it.each(['mouse', 'touch'])('picks when a %s press ends on the canvas', (pointerType) => {
        const { mouse, map, event, layerRenderInfo } = setup(2, 'click');
        mouse.pointerDown({ ...event, pointerType } as unknown as PointerEvent);
        expect(map.requestPickingFrame).not.toHaveBeenCalled();
        mouse.pointerUp({ ...event, pointerType, type: 'pointerup', buttons: 0 } as unknown as PointerEvent);
        expect(map.requestPickingFrame).toHaveBeenCalledOnce();
        expect(layerRenderInfo.pickedComps).toEqual([40, 30]);
    });

    it.each(['drag', 'cancel', 'draw', 'default'])('does not pick after %s', (gesture) => {
        const { mouse, map, event } = setup(1, gesture === 'default' ? undefined : 'click');
        if (gesture === 'draw') map.selectionTool = 'rectangle';
        mouse.pointerDown(event as unknown as PointerEvent);
        if (gesture === 'drag') mouse.pointerMove({ ...event, clientX: event.clientX + 5 } as unknown as PointerEvent);
        mouse.pointerUp({ ...event, type: gesture === 'cancel' ? 'pointercancel' : 'pointerup', buttons: 0 } as unknown as PointerEvent);
        expect(map.requestPickingFrame).not.toHaveBeenCalled();
    });
});
