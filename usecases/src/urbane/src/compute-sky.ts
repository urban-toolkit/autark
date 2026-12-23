import type { Feature, FeatureCollection } from 'geojson';
import { computeOrigin, ensureAutkIds, indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { ComputeRender } from '@urban-toolkit/autk-compute';
import { roadViewpoints } from './data';
import { buildingId, type VisibilityChange } from './compute-impact';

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
  const source = structuredClone(ensureAutkIds(roads));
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
      collection: roadViewpoints(source, crs),
      sampling: ROAD_SKY_SAMPLING,
    },
    aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
    tileSize: 64,
    coordinateOrigin,
  });

  // The camera geometry is a point. Attach its measurement back to the original road line.
  const samples = indexFeatures(roadsWithSkyClasses);
  if (samples.size !== source.features.length) {
    throw new Error('Road sky exposure returned incomplete or duplicate sample results.');
  }
  return {
    ...source,
    features: source.features.map((road) => {
      const sample = samples.get(road.autkId);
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
): Promise<VisibilityChange<AutkId>[]> {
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
  const before = new Map(ensureAutkIds(roads).features.map(f => [f.autkId, f.properties?.compute?.skyViewFactor]));
  const result = await computeRoadSkyView(proposed, roads, computeOrigin(buildings), crs);
  return ensureAutkIds(result).features.map(({ autkId: id, properties }) => {
    const previous = before.get(id);
    if (typeof previous !== 'number' || !Number.isFinite(previous) || previous < 0 || previous > 1) {
      throw new Error('A road segment is missing a valid baseline or proposed sky exposure.');
    }
    const next = properties!.compute.skyViewFactor;
    return { id, existing: previous * 100, proposed: next * 100, delta: (next - previous) * 100 };
  });
}
