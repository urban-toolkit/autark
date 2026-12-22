import { describe, expect, it } from 'vitest';
import { choices } from '@urban-toolkit/autk-ui';
import { editsCodec } from '../../src/shadows/src/ui/view';
import { applyCameraPose, cameraParam } from '../../src/shared/camera-param';
import type { BuildingEdit } from '../../src/shadows/src/scenario';

it('round-trips a replacement, its original site and a legacy freestanding addition', () => {
    const design = {
        footprint: [[0, 0], [1, 0], [1, 1], [0, 0]] as [number, number][],
        blocks: [{ height: 80, width: 100, depth: 100 }], heightMeters: 80,
    };
    const edits: BuildingEdit[] = [
        { kind: 'redevelop', sourceId: 'way/42:west;A', ...design },
        { kind: 'add', sourceId: 'proposed-tower-1', ...design },
    ];
    expect(editsCodec.parse(editsCodec.format(edits)!)).toEqual(edits);
    expect(editsCodec.parse('b:%zz:80,100,100:0,0,1,0,1,1,0,0')).toEqual([]);
});

describe('cameraParam full orientation codec', () => {
    it('round-trips a 90-degree yawed camera preserving exact up vector', () => {
        const view = choices({ cam: cameraParam() });
        const pose = [10, 20, 0, 10, 20, 500, 1, 0, 0] as [
            number, number, number, number, number, number, number, number, number,
        ];
        view.set('cam', pose);
        const encoded = view.params().get('cam');
        expect(encoded).toBe('10,20,0,10,20,500,1,0,0');

        const codec = cameraParam();
        expect(codec.parse(encoded)).toEqual([10, 20, 0, 10, 20, 500, 1, 0, 0]);
    });

    it('accepts legacy 6-number camera links by defaulting up to [0, 1, 0] and rejects zero up vectors', () => {
        const codec = cameraParam();
        expect(codec.parse('10,20,0,10,20,500')).toEqual([10, 20, 0, 10, 20, 500, 0, 1, 0]);
        expect(codec.parse('10,20,0,10,20,500,0,0,0')).toBeNull();
        expect(codec.parse('bad')).toBeNull();
    });
});

it('round-trips projection, clipping and fixed orthographic bounds in a camera snapshot', () => {
    const camera = {
        eye: [1, 2, 300], lookAt: [1, 2, 0], up: [0, 1, 0],
        direction: [0, 0, -1] as [number, number, number],
        projection: 'orthographic' as const, framingDistance: 300,
        fovyRadians: Math.PI / 4, near: 1, far: 500_000,
        orthographicBounds: { left: -30, right: 40, bottom: -20, top: 20 },
    };
    const codec = cameraParam();
    const encoded = codec.format(camera);
    expect(encoded).toMatch(/^v1:/);
    expect(codec.parse(encoded)).toEqual(camera);
});

it('rejects malformed views before either camera mutation', () => {
    const state = {
        eye: [0, 0, 100], lookAt: [0, 0, 0], up: [0, 1, 0], direction: [0, 0, -1],
        projection: 'perspective', framingDistance: 100, fovyRadians: 1, near: 1, far: 1000, orthographicBounds: null,
    };
    const calls: unknown[] = [];
    const map = { camera: {
        restoreState: (pose: unknown) => calls.push(pose),
        resetCamera: (...args: unknown[]) => calls.push(args),
    } } as unknown as Parameters<typeof applyCameraPose>[0];
    const codec = cameraParam();
    for (const patch of [
        { projection: 'other' }, { eye: state.lookAt }, { up: [0, 0, 1] }, { direction: state.up },
        { near: 0 }, { far: 1 }, { eye: [Infinity, 0, 0] }, { fovyRadians: Math.PI },
    ]) {
        const bad = { ...state, ...patch };
        expect(codec.parse('v1:' + JSON.stringify(bad))).toBeNull();
        applyCameraPose(map, bad as Parameters<typeof applyCameraPose>[1]);
    }
    applyCameraPose(map, [0, 0, 0, 0, 0, 0]);
    expect(calls).toEqual([]);
    for (const raw of ['0,0,0,0,0,100', '0,0,0,0,0,100,1,0,0', 'v1:' + JSON.stringify(state)]) {
        applyCameraPose(map, codec.parse(raw)!);
    }
    expect(calls).toEqual([[[0, 1, 0], state.lookAt, state.eye], [[1, 0, 0], state.lookAt, state.eye], state]);
});
