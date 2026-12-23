import { describe, expect, it } from 'vitest';
import { cameraParam, choices, normalizeCameraPose, type CameraSnapshot } from '../../../../src/index';

const snapshot: CameraSnapshot = {
  projection: 'perspective',
  eye: [1, 2, 300],
  lookAt: [1, 2, 0],
  up: [0, 1, 0],
  direction: [0, 0, -1],
  framingDistance: 300,
  fovyRadians: Math.PI / 4,
  near: 1,
  far: 500_000,
  orthographicBounds: null,
};
const codec = cameraParam();

describe('camera links', () => {
  it('expands old six-number links and preserves an explicit rotated up vector', () => {
    expect(codec.parse('10,20,0,10,20,500')).toEqual([10, 20, 0, 10, 20, 500, 0, 1, 0]);
    const view = choices({ cam: codec });
    const pose = [10, 20, 0, 10, 20, 500, 1, 0, 0] as const;
    view.set('cam', pose);
    const encoded = view.params().get('cam');
    expect(encoded).toBe('10,20,0,10,20,500,1,0,0');
    expect(codec.parse(encoded)).toEqual(pose);
    expect(codec.format(null)).toBeNull();
  });

  it('preserves v1 projection, clipping planes and fixed orthographic bounds', () => {
    const orthographic: CameraSnapshot = {
      ...snapshot,
      projection: 'orthographic',
      near: -10,
      orthographicBounds: { left: -30, right: 40, bottom: -20, top: 20 },
    };
    for (const camera of [snapshot, orthographic]) {
      const encoded = codec.format(camera);
      expect(encoded).toMatch(/^v1:/);
      expect(codec.parse(encoded)).toEqual(camera);
    }
  });

  it('discards truncated, malformed and degenerate links', () => {
    for (const raw of [null, 'v1:{', 'v1:null', 'bad', '0,,0,0,0,1', '0,0,0,0,0,1,0,0,0', '0,0,0,0,0,0']) {
      expect(codec.parse(raw), raw ?? 'absent').toBeNull();
    }
    expect(codec.parse('v1:' + JSON.stringify({ ...snapshot, projection: 'other' }))).toBeNull();
  });

  const invalid: Partial<CameraSnapshot>[] = [
    { eye: snapshot.lookAt },
    { up: [0, 0, 1] },
    { direction: [0, 1, 0] },
    { framingDistance: 0 },
    { near: 0 },
    { far: 1 },
    { eye: [Infinity, 0, 0] },
    { fovyRadians: Math.PI },
    { projection: 'orthographic', orthographicBounds: { left: 1, right: 1, bottom: -1, top: 1 } },
  ];
  it.each(invalid)('rejects invalid camera fields on read and write %j', (patch) => {
    const value = { ...snapshot, ...patch };
    expect(normalizeCameraPose(value)).toBeNull();
    expect(codec.parse('v1:' + JSON.stringify(value))).toBeNull();
    expect(() => codec.format(value)).toThrow(RangeError);
  });
});
