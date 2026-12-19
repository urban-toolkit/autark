import { ComputeGpgpu } from '@urban-toolkit/autk-compute';
import { applyCollectionChanges, FeatureIndex } from '@urban-toolkit/autk-core';
import { expect, it } from 'vitest';
import { makeLots } from './lots.mjs';
import { updateVolumes, volumes } from './volume.mjs';

class Meter extends ComputeGpgpu {
  bytes = 0;
  protected override createBuffer(device: GPUDevice, size: number, usage: GPUFlagsConstant, data?: ArrayBufferView) {
    this.bytes += data?.byteLength ?? 0;
    return super.createBuffer(device, size, usage, data);
  }
}

it('matches a full run after sparse and dense height changes', async () => {
  const lot = makeLots().features[0];
  const base = await volumes({
    type: 'FeatureCollection',
    features: Array.from({ length: 1000 }, (_, i) => ({
      ...lot, id: String(i), autkId: 2000 - i, properties: { ...lot.properties, height: i },
    })),
  });
  for (const count of [1, 10, 1000]) {
    const ids = new FeatureIndex(base).idsAt(Array.from({ length: count }, (_, i) => i));
    const edited = applyCollectionChanges(base, ids.map(id => ({
      op: 'set', id, path: ['height'], value: 1001,
    }))).collection;
    const full = new Meter(), subset = new Meter();
    const expected = await volumes(edited, full);
    const actual = await updateVolumes(edited, ids, async (input: typeof edited) => {
      const result = await volumes(input, subset);
      result.features.reverse();
      return result;
    });
    expect(actual).toEqual(expected);
    if (count < 1000) expect(actual.features[count]).toBe(base.features[count]);
    expect(full.bytes).toBe(8000);
    expect(subset.bytes).toBe(8 * count);
  }
});
