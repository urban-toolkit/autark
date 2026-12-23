import { isAutkId } from '@urban-toolkit/autk-core';
import type { Feature, Geometry } from 'geojson';

/** Reserve all supplied public IDs before generating keys for missing rows. */
export function resolveGeojsonIds(
  features: readonly Feature<Geometry | null>[],
  updateColumn?: string,
): (number | string)[] {
  // Set compares typed values, so numeric 0 and string "0" remain distinct.
  const reserved = new Set<number | string>();
  const required = updateColumn === 'geojson_id' || updateColumn === 'id';
  features.forEach(({ id }, index) => {
    if (id == null) {
      if (required) throw new Error(`Feature ID is required for an update by ${updateColumn} at index ${index}`);
      return;
    }
    if (typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) {
      throw new Error(`Invalid GeoJSON feature ID at index ${index}`);
    }
    if (reserved.has(id)) throw new Error(`Duplicate GeoJSON feature ID: ${JSON.stringify(id)}`);
    reserved.add(id);
  });

  return features.map(({ id }, index) => {
    if (id != null) return id;
    let candidate = `autk-feature-${index}`;
    while (reserved.has(candidate)) candidate += '-generated';
    reserved.add(candidate);
    return candidate;
  });
}

/** Validate contributor lists before SQL conversion can coerce invalid IDs. */
export function hasSourceIds(features: readonly Feature<Geometry | null>[]): boolean {
  let present = false;
  for (const feature of features) {
    if (!('sourceAutkIds' in feature) || feature.sourceAutkIds === undefined) continue;
    const ids = feature.sourceAutkIds;
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || !Array.from(ids).every(isAutkId)) {
      throw new TypeError('Expected distinct, valid sourceAutkIds for each derived feature.');
    }
    present = true;
  }
  return present;
}
