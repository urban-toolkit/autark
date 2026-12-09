import type { Feature, FeatureCollection, GeometryCollection, Point } from 'geojson';
import { computeBoundingBox, computeGeometryCentroid, normalizeBuildingFeature } from '@urban-toolkit/autk-core';
import { ComputeRender } from '@urban-toolkit/autk-compute';
import {
    buildMassingFeature,
    defaultMassingBlocks,
    type MassingBlock,
} from '../shared/building-massing';

export const IMPACT_RANGE = 1500;
export type ProposalBlock = MassingBlock;
export const defaultBlocks = defaultMassingBlocks;
export type ImpactView = 'existing' | 'proposed' | 'difference';
export type VisibilityChange = { id: string; existing: number; proposed: number; delta: number };
/** Only absolute changes strictly greater than this many percentage points count as impacts. */
export const IMPACT_CHANGE_THRESHOLD = 1;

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
    const parts = buildingParts(site);
    if (!parts.some(part => part.area > 0 && Number.isFinite(part.height) && part.height > part.base)) {
        throw new Error('This site needs a building height for the baseline.');
    }
    return buildMassingFeature(customFootprint ?? site, blocks, { id: buildingId(site) ?? site.id });
}

function buildingParts(building: Feature) {
    const normalized = normalizeBuildingFeature(building);
    return normalized.geometry.geometries.map((geometry, geometryIndex) => {
        const attrs = normalized.properties?.parts.find((part: { geometryIndex: number }) => part.geometryIndex === geometryIndex) ?? {};
        const props = normalized.properties ?? {};
        const heightKeys = ['height', 'building:height', 'levels', 'building:levels'];
        const baseKeys = ['min_height', 'min_level', 'building:min_level'];
        const heightKey = heightKeys.find(key => key in attrs) ?? heightKeys.find(key => key in props);
        const baseKey = baseKeys.find(key => key in attrs) ?? baseKeys.find(key => key in props);
        const height = heightKey === undefined ? 0 : Number.parseFloat(String(attrs[heightKey] ?? props[heightKey])) * (heightKey.endsWith('levels') ? 3.4 : 1);
        const base = baseKey === undefined ? 0 : (Number.parseFloat(String(attrs[baseKey] ?? props[baseKey])) || 0) * (baseKey.endsWith('level') ? 3.4 : 1);
        const bounds = computeBoundingBox(geometry);
        const area = bounds ? (bounds.maxLon - bounds.minLon) * (bounds.maxLat - bounds.minLat) : 0;
        return { geometry, area, height, base };
    });
}

function mainFootprint(building: Feature) {
    return buildingParts(building).filter(part => part.area > 0 && Number.isFinite(part.height) && part.height > part.base)
        .sort((a, b) => b.area - a.area)[0];
}

/** Includes every intersecting building in the context, independent of neighborhood membership. */
export function nearbyBuildings(buildings: FeatureCollection, center: Feature, range: number): FeatureCollection {
    const bounds = computeBoundingBox(center.geometry);
    if (!bounds) throw new Error('This building does not have usable geometry.');
    return { type: 'FeatureCollection', features: buildings.features.filter(feature => {
        const b = computeBoundingBox(feature.geometry);
        return b && b.maxLon >= bounds.minLon - range && b.minLon <= bounds.maxLon + range
            && b.maxLat >= bounds.minLat - range && b.minLat <= bounds.maxLat + range;
    }) };
}

export function impactScene(buildings: FeatureCollection, siteId: string, targetId: string, proposal: Feature | null) {
    if (siteId === targetId) throw new Error('Choose a different building as the view target.');
    const site = buildings.features.find(feature => buildingId(feature) === siteId);
    const target = buildings.features.find(feature => buildingId(feature) === targetId);
    if (!site || !target) throw new Error('The site or view target is missing from the building scene.');
    const footprint = mainFootprint(target);
    const origin = footprint && computeGeometryCentroid(footprint.geometry);
    const siteCenter = computeGeometryCentroid(site.geometry);
    if (!origin || !siteCenter || !footprint) {
        throw new Error('The site and view target need usable geometry, and the target needs a building height.');
    }
    if (Math.hypot(siteCenter[0] - origin[0], siteCenter[1] - origin[1]) > IMPACT_RANGE) {
        throw new Error('Choose a view target within the analysis distance of the site (1,500 projected map units).');
    }
    const existing = nearbyBuildings(buildings, target, IMPACT_RANGE);
    existing.features = existing.features.filter(feature => buildingId(feature) !== targetId);
    const proposed = {
        ...existing,
        features: proposal === null
            ? existing.features.filter(feature => buildingId(feature) !== siteId)
            : existing.features.map(feature => buildingId(feature) === siteId ? proposal : feature),
    };
    const viewpoints: FeatureCollection<Point> = { type: 'FeatureCollection', features: Array.from({ length: VIEW_HEIGHTS }, (_, index) => 0.1 + 0.85 * index / (VIEW_HEIGHTS - 1)).map(fraction => ({
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [origin[0], origin[1], footprint.base + fraction * (footprint.height - footprint.base)] },
    })) };
    return { existing, proposed, viewpoints };
}

export function compareVisibility(ids: string[], existing: ReadonlyMap<string, number>, proposed: ReadonlyMap<string, number>): VisibilityChange[] {
    return ids.map(id => {
        const before = (existing.get(id) ?? 0) * 100, after = (proposed.get(id) ?? 0) * 100;
        return { id, existing: before, proposed: after, delta: after - before };
    });
}

/** Camera samples per impact run: one per height, each looking out in every direction. */
export const VIEW_HEIGHTS = 8;
export const VIEW_DIRECTIONS = 36;

export async function computeImpact(buildings: FeatureCollection, siteId: string, targetId: string, proposal: Feature | null): Promise<VisibilityChange[]> {
    const scene = impactScene(buildings, siteId, targetId, proposal);
    // Report every building present in either scene, including the site, so a change is never
    // dropped for lacking a footprint or for being the development itself.
    const ids = [...new Set([...scene.existing.features, ...scene.proposed.features]
        .flatMap(feature => { const id = buildingId(feature); return id ? [id] : []; }))];
    const render = new ComputeRender();
    const measure = async (collection: FeatureCollection) => {
        const result = await render.run({
            layers: [{ id: 'buildings', type: 'buildings', collection: { ...collection, features: collection.features.map(feature => ({
                ...feature, properties: { ...feature.properties, urbaneId: buildingId(feature) },
            })) }, objectIdProperty: 'urbaneId' }],
            viewpoints: { collection: scene.viewpoints, sampling: { directions: VIEW_DIRECTIONS } },
            camera: { fov: 45, clip: { near: 1, far: IMPACT_RANGE } },
            aggregation: { type: 'objects' }, tileSize: 96,
        });
        const ratios = new Map<string, number>();
        for (const feature of result.features) {
            const objects = feature.properties?.compute?.render?.objects as Record<string, { sampleRatio: number }> | undefined;
            for (const [key, { sampleRatio }] of Object.entries(objects ?? {})) {
                const id = decodeURIComponent(key.slice('buildings:'.length));
                ratios.set(id, (ratios.get(id) ?? 0) + sampleRatio / result.features.length);
            }
        }
        return ratios;
    };
    return compareVisibility(ids, await measure(scene.existing), await measure(scene.proposed));
}
