import type { Feature, FeatureCollection, Geometry, GeometryCollection, Point } from 'geojson';
import { computeBoundingBox, computeGeometryCentroid, crsMetresPerUnit, DEFAULT_WORKSPACE_CRS, resolveBuildingParts } from '@urban-toolkit/autk-core';
import { ComputeRender } from '@urban-toolkit/autk-compute';
import { buildMassingFeature, defaultMassingBlocks, type MassingBlock } from '../../shared/building-massing';

import { VIEW_RANGE_MAP_UNITS } from './config';
export type ProposalBlock = MassingBlock;
export const defaultBlocks = defaultMassingBlocks;
export type ImpactView = 'existing' | 'proposed';
type Comparison = { existing: number; proposed: number; delta: number };
export type VisibilityChange = Comparison & { id: string; coverage?: Comparison };
/** Only absolute changes strictly greater than this many percentage points count as impacts. */
export const IMPACT_CHANGE_THRESHOLD = 1;

// Map colors use unrounded percentage points, just like the impact summary.
export function impactClass(delta: number | undefined, target = false) {
  if (target) return 'View target';
  if (delta === undefined || !Number.isFinite(delta)) return 'Not analyzed';
  if (delta < -IMPACT_CHANGE_THRESHOLD) return 'Loss';
  if (delta > IMPACT_CHANGE_THRESHOLD) return 'Gain';
  return 'No measured change';
}

export function buildingId(feature: Feature | undefined): string | undefined {
  const id = feature?.properties?.building_id ?? feature?.id;
  return typeof id === 'number' || (typeof id === 'string' && id !== '') ? String(id) : undefined;
}

/** Builds a vertical stack of blocks from the original site footprint or a newly drawn footprint. */
export function buildProposal(
  site: Feature,
  blocks: readonly ProposalBlock[] = defaultBlocks(),
  customFootprint?: Feature,
): Feature<GeometryCollection> {
  if (!mainFootprint(site)) {
    throw new Error('This site needs a building height for the baseline.');
  }
  return buildMassingFeature(customFootprint ?? site, blocks, { id: buildingId(site) ?? site.id });
}

// Core resolves wall elevations. Urbane places cameras in the valid part with the largest bounding box.
function mainFootprint(building: Feature) {
  let largest: { geometry: Geometry; area: number; height: number; base: number } | undefined;
  for (const { geometry, wall } of resolveBuildingParts(building)) {
    if (wall.status !== 'valid') continue;
    const bounds = computeBoundingBox(geometry);
    if (!bounds) continue;
    const area = (bounds.maxLon - bounds.minLon) * (bounds.maxLat - bounds.minLat);
    if (area > (largest?.area ?? 0)) {
      largest = { geometry, area, height: wall.topMeters, base: wall.baseMeters };
    }
  }
  return largest;
}

// The DB supplies the bounded scene. The camera still uses the main wall of the target.
export function impactScene(buildings: FeatureCollection, siteId: string, targetId: string, proposal: Feature | null, crs = DEFAULT_WORKSPACE_CRS) {
  if (siteId === targetId) throw new Error('Choose a different building as the view target.');
  const site = buildings.features.find((feature) => buildingId(feature) === siteId);
  const target = buildings.features.find((feature) => buildingId(feature) === targetId);
  if (!site || !target) throw new Error('The site or view target is missing from the building scene.');
  const footprint = mainFootprint(target);
  const origin = footprint && computeGeometryCentroid(footprint.geometry);
  const siteCenter = computeGeometryCentroid(site.geometry);
  if (!origin || !siteCenter || !footprint) {
    throw new Error('The site and view target need usable geometry, and the target needs a building height.');
  }
  if (Math.hypot(siteCenter[0] - origin[0], siteCenter[1] - origin[1]) > VIEW_RANGE_MAP_UNITS) {
    throw new Error('Choose a view target within the analysis distance of the site (1,500 projected map units).');
  }
  // The camera looks out from inside the target. Remove its own walls before testing visibility.
  const existing = { ...buildings, features: buildings.features.filter((feature) => buildingId(feature) !== targetId) };
  const proposed = {
    ...existing,
    features:
      proposal === null
        ? existing.features.filter((feature) => buildingId(feature) !== siteId)
        : existing.features.map((feature) => (buildingId(feature) === siteId ? proposal : feature)),
  };
  // Evenly sample from 10% to 95% of the main part's wall height.
  const metersPerUnit = crsMetresPerUnit(crs) ?? 1;
  const viewpoints: FeatureCollection<Point> = {
    type: 'FeatureCollection',
    features: Array.from({ length: VIEW_HEIGHTS }, (_, index) => 0.1 + (0.85 * index) / (VIEW_HEIGHTS - 1)).map(
      (fraction) => ({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Point',
          coordinates: [origin[0], origin[1], (footprint.base + fraction * (footprint.height - footprint.base)) / metersPerUnit],
        },
      }),
    ),
  };
  return { existing, proposed, viewpoints };
}

export function compareVisibility(
  ids: string[],
  existing: ReadonlyMap<string, number>,
  proposed: ReadonlyMap<string, number>,
): VisibilityChange[] {
  return ids.map((id) => {
    const before = (existing.get(id) ?? 0) * 100,
      after = (proposed.get(id) ?? 0) * 100;
    return { id, existing: before, proposed: after, delta: after - before };
  });
}

/** Camera samples per impact run: one per height, each looking out in every direction. */
export const VIEW_HEIGHTS = 8;
export const VIEW_DIRECTIONS = 36;

// Loaded buildings already have this key. Adapt only features that use a GeoJSON ID instead.
function withBuildingIds(collection: FeatureCollection): FeatureCollection {
  if (collection.features.every((feature) => feature.properties?.building_id != null)) return collection;
  const features = collection.features.map((feature) =>
    feature.properties?.building_id != null
      ? feature
      : {
          ...feature,
          properties: { ...feature.properties, building_id: buildingId(feature) },
        },
  );
  return { ...collection, features };
}

export async function computeImpact(
  buildings: FeatureCollection,
  siteId: string,
  targetId: string,
  proposal: Feature | null,
  crs?: string,
): Promise<VisibilityChange[]> {
  const scene = impactScene(buildings, siteId, targetId, proposal, crs);
  // Report every building present in either scene, including the site, so a change is never
  // dropped for lacking a footprint or for being the development itself.
  const ids = [
    ...new Set(
      [...scene.existing.features, ...scene.proposed.features].flatMap((feature) => {
        const id = buildingId(feature);
        return id ? [id] : [];
      }),
    ),
  ];
  const render = new ComputeRender();
  const measure = async (collection: FeatureCollection) => {
    const result = await render.run({
      layers: [
        {
          id: 'buildings',
          type: 'buildings',
          crs,
          collection: withBuildingIds(collection),
          objectIdProperty: 'building_id',
        },
      ],
      viewpoints: { collection: scene.viewpoints, sampling: { directions: VIEW_DIRECTIONS } },
      camera: { fov: 45, clip: { near: 1, far: VIEW_RANGE_MAP_UNITS } },
      aggregation: { type: 'objects', coverage: 'tile-pixels' },
      tileSize: 96,
    });
    // Compute reports visibility per viewpoint. Give each camera height the same weight.
    const ratios = new Map<string, number>();
    const pixels = new Map<string, number>();
    for (const feature of result.features) {
      const objects = feature.properties?.compute?.render?.objects as
        Record<string, { sampleRatio: number; coverage?: { fraction: number } }> | undefined;
      for (const [key, { sampleRatio, coverage }] of Object.entries(objects ?? {})) {
        const id = decodeURIComponent(key.slice('buildings:'.length));
        if (coverage) pixels.set(id, (pixels.get(id) ?? 0) + coverage.fraction / result.features.length);
        ratios.set(id, (ratios.get(id) ?? 0) + sampleRatio / result.features.length);
      }
    }
    return { ratios, pixels };
  };
  const before = await measure(scene.existing);
  const after = await measure(scene.proposed);
  // Keep the map and threshold on the original measurement. Report image share alongside it.
  return compareVisibility(ids, before.ratios, after.ratios).map((row) => {
    if (!before.pixels.has(row.id) && !after.pixels.has(row.id)) return row;
    const existing = (before.pixels.get(row.id) ?? 0) * 100;
    const proposed = (after.pixels.get(row.id) ?? 0) * 100;
    return { ...row, coverage: { existing, proposed, delta: proposed - existing } };
  });
}
