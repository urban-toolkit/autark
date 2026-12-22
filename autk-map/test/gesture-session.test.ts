import { describe, expect, it, vi } from 'vitest';
import { MouseEvents } from '../src/events-mouse';

function setup(orbit: 'centroid' | 'off' | 'twist' = 'centroid') {
    const captured = new Set<number>();
    const canvas = {
        focus: vi.fn(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }),
        setPointerCapture: (id: number) => captured.add(id),
        hasPointerCapture: (id: number) => captured.has(id),
        releasePointerCapture: (id: number) => captured.delete(id),
    };
    const camera = { translate: vi.fn(), zoom: vi.fn(), yaw: vi.fn(), pitch: vi.fn() };
    const pick = vi.fn(),
        emit = vi.fn();
    const map = {
        canvas,
        renderer: { canvas, cssWidth: 200, cssHeight: 100 },
        camera,
        selectionTool: 'none',
        activeClickLayer: { layerRenderInfo: { isClick: true } },
        requestPickingFrame: pick,
        emitCameraEvent: emit,
    };
    const input = new MouseEvents(map as never, 'click', orbit);
    function send(
        type: string,
        pointerId = 1,
        clientX = 50,
        pointerType = 'touch',
        timeStamp = 10,
        clientY = 40,
    ) {
        const event = {
            type,
            target: canvas,
            clientX,
            clientY,
            pointerId,
            pointerType,
            timeStamp,
            button: 0,
            buttons: 1,
            preventDefault: vi.fn(),
            stopPropagation: vi.fn(),
        } as unknown as PointerEvent;
        if (type === 'pointerdown') input.pointerDown(event);
        else if (type === 'pointermove') input.pointerMove(event);
        else input.pointerUp(event);
    }
    return { send, camera, pick, emit, captured, input };
}

describe('navigation sessions', () => {
    it('keeps jitter inside tap tolerance and rejects a long hold or distant release', () => {
        const { send, pick, camera } = setup();
        send('pointerdown');
        send('pointermove', 1, 55);
        send('pointerup', 1, 56);
        send('pointerdown');
        send('pointerup', 1, 50, 'touch', 600);
        send('pointerdown');
        send('pointerup', 1, 75);
        expect(pick).toHaveBeenCalledOnce();
        expect(camera.translate).not.toHaveBeenCalled();
    });
    it('uses cumulative excursion and never picks after returning to origin', () => {
        const { send, pick, camera } = setup();
        send('pointerdown');
        for (const x of [53, 56, 59, 50]) send('pointermove', 1, x);
        send('pointerup');
        expect(camera.translate).toHaveBeenCalledTimes(2);
        expect(pick).not.toHaveBeenCalled();
    });
    it.each(['mouse', 'pen', 'touch'])('ignores unowned moves and releases during %s input', (type) => {
        const { send, camera, emit } = setup();
        send('pointermove', 8, 60, type);
        send('pointerdown', 1, 50, type);
        send('pointermove', 2, 80, type);
        send('pointerup', 2, 80, type);
        send('pointermove', 1, 70, type);
        send('pointerup', 1, 70, type);
        expect(camera.translate).toHaveBeenCalledOnce();
        expect(emit.mock.calls.map((c) => c[0])).toEqual(['start', 'move', 'end']);
    });
    it('rebases on finger removal, ignores third and pen, and cancels exactly once', () => {
        const { send, pick, emit, captured, camera } = setup();
        send('pointerdown');
        send('pointerdown', 2, 100);
        send('pointerdown', 3, 150);
        send('pointerdown', 4, 60, 'pen');
        send('pointermove', 3, 160);
        send('pointermove', 2, 120);
        send('pointerup', 1);
        send('pointermove', 2, 125);
        send('pointercancel', 2);
        send('pointerup', 2);
        expect(camera.zoom).toHaveBeenCalledOnce();
        expect(camera.translate).toHaveBeenCalledWith(-5 / 200, 0);
        expect(emit.mock.calls.map((c) => c[0])).toEqual(['start', 'move', 'move', 'end']);
        expect(captured.size).toBe(0);
        expect(pick).not.toHaveBeenCalled();
    });
    it('never picks a stationary pair or a cancelled tap', () => {
        const { send, pick, input } = setup();
        send('pointerdown');
        send('pointerdown', 2, 100);
        send('pointerup', 2);
        send('pointerup');
        send('pointerdown');
        input.cancelGesture();
        send('pointerup');
        expect(pick).not.toHaveBeenCalled();
    });
});

it('accumulates slow scale changes and does not switch to orbit', () => {
    const { send, camera, pick } = setup();
    send('pointerdown', 1, 50);
    send('pointerdown', 2, 150);
    for (let x = 151; x < 155; x++) send('pointermove', 2, x);
    expect(camera.zoom).not.toHaveBeenCalled();
    send('pointermove', 2, 155);
    expect(camera.zoom).toHaveBeenCalledWith(expect.closeTo(5 * (100 / 105 - 1)), 0.5125, 0.6);
    send('pointermove', 2, 156);
    send('pointermove', 1, 60);
    send('pointerup', 1);
    send('pointerup', 2);
    expect(camera.yaw).not.toHaveBeenCalled();
    expect(pick).not.toHaveBeenCalled();
});

it.each(['pitch', 'twist', 'off', 'centroid'])('recognizes %s for a pair', (mode) => {
    const { send, camera } = setup(mode === 'off' || mode === 'centroid' ? mode : 'twist');
    send('pointerdown', 1, 50);
    send('pointerdown', 2, 150);
    send('pointermove', 1, 50, 'touch', 20, 50);
    send('pointermove', 2, 150, 'touch', 21, mode === 'twist' ? 30 : 50);
    expect(camera.pitch).toHaveBeenCalledTimes(mode === 'pitch' || mode === 'centroid' ? 1 : 0);
    expect(camera.yaw).toHaveBeenCalledTimes(mode === 'twist' ? 1 : 0);
    expect(camera.zoom).not.toHaveBeenCalled();
});

it('uses the short turn across the angle boundary, then unlocks for the next pair', () => {
    const { send, camera, pick } = setup('twist');
    send('pointerdown', 1, 150, 'touch', 0, 40);
    send('pointerdown', 2, 50, 'touch', 0, 42);
    send('pointermove', 1, 150, 'touch', 10, 46);
    send('pointermove', 2, 50, 'touch', 11, 36);
    expect(Math.abs(camera.yaw.mock.calls[0][0])).toBeLessThan(0.15);
    send('pointerup', 2);
    send('pointerdown', 3, 50, 'touch', 20, 46);
    send('pointermove', 3, 35, 'touch', 21, 46);
    expect(camera.zoom).toHaveBeenCalledOnce();
    send('pointerup', 3);
    send('pointerup', 1);
    expect(pick).not.toHaveBeenCalled();
});
