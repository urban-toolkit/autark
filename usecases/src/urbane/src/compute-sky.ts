import type { Feature, FeatureCollection } from 'geojson';
import { computeOrigin } from '@urban-toolkit/autk-core';
import { ComputeRender } from '@urban-toolkit/autk-compute';
import { roadViewpoints } from './data';
import { buildingId, type VisibilityChange } from './compute-impact';
import { ROAD_IMPACT_ID } from './config';
export { ROAD_IMPACT_ID } from './config';

export const ROAD_SKY_SAMPLING = { directions: 1, pitchDeg: 90 } as const;

/**
 * Measure the visible sky at one upward-facing camera per road segment.
 * Baseline and proposal share a coordinate origin so GPU rounding is comparable.
 */
export async function computeRoadSkyView(
  buildings: FeatureCollection,
  roads: FeatureCollection,
  coordinateOrigin: [number, number] = computeOrigin(buildings),
  crs?: string,
): Promise<FeatureCollection> {
  const roadsWithSkyClasses = await new ComputeRender().run({
    layers: [
      {
        id: 'table_osm_buildings',
        collection: buildings,
        type: 'buildings',
        crs,
      },
    ],
    viewpoints: {
      collection: roadViewpoints(roads, crs),
      sampling: ROAD_SKY_SAMPLING,
    },
    aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
    tileSize: 64,
    coordinateOrigin,
  });

  // The camera geometry is a point. Attach its measurement back to the original road line.
  const samples = new Map(roadsWithSkyClasses.features.map((feature) => [feature.id, feature]));
  if (samples.size !== roads.features.length || roadsWithSkyClasses.features.length !== roads.features.length) {
    throw new Error('Road sky exposure returned incomplete or duplicate sample results.');
  }
  return {
    ...roads,
    features: roads.features.map((road: Feature, index) => {
      const sample = samples.get(index);
      if (!sample) throw new Error('A road segment is missing its sky-exposure sample.');
      const properties = sample.properties ?? {};
      const skyViewFactor = properties.compute?.render?.classes?.sky;
      if (
        typeof skyViewFactor !== 'number' ||
        !Number.isFinite(skyViewFactor) ||
        skyViewFactor < 0 ||
        skyViewFactor > 1
      ) {
        throw new Error('A road segment is missing a valid sky-exposure result.');
      }
      return {
        ...road,
        properties: {
          ...properties,
          compute: {
            ...(properties.compute ?? {}),
            skyViewFactor,
          },
        },
      };
    }),
  };
}

/** Reuses the startup baseline and changes only the development site in the full occluder scene. */
export async function computeSkyImpact(
  buildings: FeatureCollection,
  siteId: string,
  proposal: Feature | null,
  roads: FeatureCollection,
  crs?: string,
): Promise<VisibilityChange[]> {
  if (!roads.features.length) throw new Error('No road segments are available around this site.');
  if (!buildings.features.some((feature) => buildingId(feature) === siteId))
    throw new Error('The development site is missing from the building scene.');
  const proposed = {
    ...buildings,
    features:
      proposal === null
        ? buildings.features.filter((feature) => buildingId(feature) !== siteId)
        : buildings.features.map((feature) => (buildingId(feature) === siteId ? proposal : feature)),
  };
  const result = await computeRoadSkyView(proposed, roads, computeOrigin(buildings), crs);
  const after = new Map<string, number>();
  for (const feature of result.features) {
    const id = feature.properties?.[ROAD_IMPACT_ID];
    const value = feature.properties?.compute?.skyViewFactor;
    if (
      typeof id !== 'string' ||
      after.has(id) ||
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1
    ) {
      throw new Error('Road sky exposure returned an invalid or duplicate segment result.');
    }
    after.set(id, value);
  }
  return roads.features.map((feature) => {
    const id = feature.properties?.[ROAD_IMPACT_ID];
    const before = feature.properties?.compute?.skyViewFactor;
    const next = after.get(id);
    if (
      typeof id !== 'string' ||
      typeof before !== 'number' ||
      !Number.isFinite(before) ||
      before < 0 ||
      before > 1 ||
      next === undefined
    ) {
      throw new Error('A road segment is missing a valid baseline or proposed sky exposure.');
    }
    return { id, existing: before * 100, proposed: next * 100, delta: (next - before) * 100 };
  });
}
