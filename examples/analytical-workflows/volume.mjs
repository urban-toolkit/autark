import { applyCollectionChanges } from '@urban-toolkit/autk-core';
import { ComputeGpgpu } from '@urban-toolkit/autk-compute';

// A rectangular prism per lot. Its simulated footprint fills the entire lot.
export function volumes(collection, pipeline = new ComputeGpgpu()) {
  return pipeline.run({
    collection,
    variableMapping: { area: 'area', height: 'height' },
    resultField: 'volume',
    wgslBody: 'return area * height;',
  });
}

// Only area and height on this same lot influence its volume.
export async function updateVolumes(collection, ids, run = volumes) {
  const pending = new Set(ids);
  if (!pending.size) return collection;
  const features = collection.features.filter(f => pending.has(f.autkId));
  if (features.length !== pending.size) throw new Error('Unknown or duplicate lot');
  const result = await run({ type: 'FeatureCollection', features });
  const changes = result.features.map(({ autkId: id, properties }) => {
    const value = properties?.compute?.volume;
    if (!pending.delete(id) || !Number.isFinite(value)) throw new Error('Invalid volume result');
    return { op: 'set', id, path: ['compute', 'volume'], value };
  });
  if (pending.size) throw new Error('Missing volume result');
  return applyCollectionChanges(collection, changes).collection;
}
