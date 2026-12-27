import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MouseEvents } from '../../../../src/events-mouse';
import { MapCamera } from '../../../../src/map-camera';

let frame: (() => void) | undefined;
beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
        frame = run;
        return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => { frame = undefined; });
});
afterEach(() => {
    frame = undefined;
    vi.unstubAllGlobals();
});

function nextFrame() {
    const run = frame;
    frame = undefined;
    run?.();
}

function setup(orbit: 'centroid' | 'off' | 'twist' = 'centroid', pickOn: 'click' | 'tap-or-double-click' = 'click') {
    const captured = new Set<number>();
    const canvas = {
        focus: vi.fn(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }),
        setPointerCapture: (id: number) => captured.add(id),
        hasPointerCapture: (id: number) => captured.has(id),
        releasePointerCapture: (id: number) => captured.delete(id),
    };
    const camera = { translate: vi.fn(), zoom: vi.fn(), yaw: vi.fn(), turnAt: vi.fn(), pitch: vi.fn() };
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
    const input = new MouseEvents(map as never, pickOn, orbit);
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
        else if (type === 'dblclick') input.mouseDoubleClick(event);
        else input.pointerUp(event);
    }
    return { send, camera, pick, emit, captured, input };
}

describe('navigation sessions', () => {
    it('picks once per tap or mouse double-click as the active pointer changes', () => {
        const { send, pick } = setup('centroid', 'tap-or-double-click');
        const press = (pointer: string) => {
            send('pointerdown', 1, 50, pointer);
            send('pointerup', 1, 50, pointer);
        };
        press('touch');
        send('dblclick');
        expect(pick).toHaveBeenCalledTimes(1);
        for (const pointer of ['mouse', 'pen']) {
            pick.mockClear();
            press(pointer);
            press(pointer);
            expect(pick).not.toHaveBeenCalled();
            send('dblclick', 1, 50, pointer);
            expect(pick).toHaveBeenCalledOnce();
        }
        press('touch');
        expect(pick).toHaveBeenCalledTimes(2);
        send('pointerdown');
        send('pointercancel');
        send('dblclick');
        expect(pick).toHaveBeenCalledTimes(2);
    });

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
    for (let x = 151; x <= 155; x++) send('pointermove', 2, x);
    expect(camera.zoom).not.toHaveBeenCalled();
    nextFrame();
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
    nextFrame();
    expect(camera.pitch).toHaveBeenCalledTimes(mode === 'pitch' || mode === 'centroid' ? 1 : 0);
    expect(camera.turnAt).toHaveBeenCalledTimes(mode === 'twist' ? 1 : 0);
    expect(camera.yaw).not.toHaveBeenCalled();
    expect(camera.zoom).not.toHaveBeenCalled();
});

it('uses the short turn across the angle boundary, then unlocks for the next pair', () => {
    const { send, camera, pick } = setup('twist');
    send('pointerdown', 1, 150, 'touch', 0, 40);
    send('pointerdown', 2, 50, 'touch', 0, 42);
    send('pointermove', 1, 150, 'touch', 10, 46);
    send('pointermove', 2, 50, 'touch', 11, 36);
    nextFrame();
    expect(Math.abs(camera.turnAt.mock.calls[0][0])).toBeLessThan(0.15);
    send('pointerup', 2);
    send('pointerdown', 3, 50, 'touch', 20, 46);
    send('pointermove', 3, 35, 'touch', 21, 46);
    nextFrame();
    expect(camera.zoom).toHaveBeenCalledOnce();
    send('pointerup', 3);
    send('pointerup', 1);
    expect(pick).not.toHaveBeenCalled();
});

it('lets a twist join a pinch, but ignores a slight turn', () => {
    const { send, camera } = setup('twist');
    send('pointerdown', 1, 50);
    send('pointerdown', 2, 150);
    send('pointermove', 2, 165, 'touch', 20, 46); // 15% wider, about 3 degrees
    nextFrame();
    expect(camera.zoom).toHaveBeenCalledOnce();
    expect(camera.turnAt).not.toHaveBeenCalled();
    send('pointermove', 2, 165, 'touch', 21, 70); // about 15 degrees in total
    send('pointermove', 2, 180, 'touch', 22, 80);
    nextFrame();
    expect(camera.turnAt).toHaveBeenCalled();
    expect(camera.zoom.mock.calls.length).toBeGreaterThan(1);
});

it('discards pending motion when a pinch is canceled before the frame', () => {
    const { send, camera } = setup();
    send('pointerdown', 1, 50);
    send('pointerdown', 2, 150);
    send('pointermove', 2, 210);
    send('pointercancel', 2);
    nextFrame();
    expect(camera.zoom).not.toHaveBeenCalled();
});

it('ignores jitter from the previous frame when the second finger reports first', () => {
    const { send, camera } = setup();
    send('pointerdown', 1, 50);
    send('pointerdown', 2, 150);
    send('pointermove', 1, 51);
    nextFrame();
    send('pointermove', 2, 160);
    send('pointermove', 1, 60);
    nextFrame();
    expect(camera.yaw).toHaveBeenCalledOnce();
    expect(camera.zoom).not.toHaveBeenCalled();
});

it('combines pinch and twist when the fingers spread while moving down', () => {
    const { send, camera } = setup('twist');
    send('pointerdown', 1, 50, 'touch', 0, 50);
    send('pointerdown', 2, 150, 'touch', 0, 50);
    send('pointermove', 1, 30, 'touch', 16, 59);
    send('pointermove', 2, 170, 'touch', 16, 90);
    nextFrame();
    expect(camera.zoom).toHaveBeenCalledOnce();
    expect(camera.turnAt).toHaveBeenCalledOnce();
    expect(camera.pitch).not.toHaveBeenCalled();
});

it('twists around a planted finger', () => {
    const { send, camera } = setup('twist');
    send('pointerdown', 1, 50);
    send('pointerdown', 2, 150);
    send('pointermove', 2, 98 + 50, 'touch', 20, 60); // about 11.5 degrees clockwise
    nextFrame();
    expect(camera.turnAt).toHaveBeenCalledWith(expect.closeTo(Math.atan2(20, 98)), expect.any(Number), expect.any(Number));
});

describe.each([50, 120])('fingers %i px apart that report one at a time', (gap) => {
    // Displacement of each finger per frame, and the only camera motion it may cause.
    const motions = [
        ['centroid', 'yaw', [10, 0], [10, 0]],
        ['centroid', 'pitch', [0, 10], [0, 10]],
        ['centroid', 'zoom', [-6, 0], [6, 0]],
        ['twist', 'pitch', [0, 20], [0, 20]],
        ['twist', 'zoom', [-6, 0], [6, 0]],
        ['twist', 'turnAt', [0, -5], [0, 5]],
    ] as const;
    it.each(motions.flatMap((motion) => [[1, 2], [2, 1]].map((order) => [...motion, order] as const)))(
        'reads %s input as %s for moves %j and %j in order %j', (orbit, expected, a, b, order) => {
            const { send, camera, pick } = setup(orbit);
            const at = { 1: [40, 20], 2: [40 + gap, 20] };
            send('pointerdown', 1, at[1][0], 'touch', 0, at[1][1]);
            send('pointerdown', 2, at[2][0], 'touch', 0, at[2][1]);
            for (let frame = 1; frame <= 3; frame++) {
                for (const id of order as (1 | 2)[]) {
                    const step = id === 1 ? a : b;
                    at[id] = [at[id][0] + step[0], at[id][1] + step[1]];
                    send('pointermove', id, at[id][0], 'touch', frame * 16, at[id][1]);
                }
                nextFrame();
            }
            for (const name of ['zoom', 'yaw', 'pitch', 'turnAt'] as const) {
                if (name === expected) expect(camera[name]).toHaveBeenCalled();
                // A wide twist also changes the finger distance, which may add a real zoom.
                else if (expected !== 'turnAt' || name !== 'zoom') expect(camera[name]).not.toHaveBeenCalled();
            }
            send('pointerup', 2, at[2][0], 'touch', 100, at[2][1]);
            expect(camera.translate).not.toHaveBeenCalled();
            send('pointermove', 1, at[1][0] + 4, 'touch', 116, at[1][1]);
            expect(camera.translate).toHaveBeenCalledExactlyOnceWith(-4 / 200, 0);
            send('pointerup', 1, at[1][0] + 4, 'touch', 130, at[1][1]);
            expect(pick).not.toHaveBeenCalled();
        });
});

it.each([0, -0.7])('keeps the ground under the fingers when turning with a pitch of %s', (pitch) => {
    const camera = new MapCamera(() => {});
    camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 1000]);
    camera.resize(800, 600);
    camera.pitch(pitch);
    camera.update();
    const before = camera.getGroundPoint(0.7, 0.4, 1e6);
    const other = camera.getGroundPoint(0.5, 0.4, 1e6);
    camera.turnAt(0.5, 0.7, 0.4);
    camera.update();
    const after = camera.getGroundPoint(0.7, 0.4, 1e6);
    expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeLessThan(0.1);
    // The rest of the view does turn.
    const moved = camera.getGroundPoint(0.5, 0.4, 1e6);
    expect(Math.hypot(moved[0] - other[0], moved[1] - other[1])).toBeGreaterThan(50);
});
