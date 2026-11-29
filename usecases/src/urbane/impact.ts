import type { Feature, FeatureCollection, GeometryCollection, Point, Position } from 'geojson';
import { intersection, union } from 'polyclip-ts';
import { computeBoundingBox, computeGeometryCentroid, normalizeBuildingFeature } from '@urban-toolkit/autk-core';
import { ComputeRender } from '@urban-toolkit/autk-compute';

export const IMPACT_RANGE = 1500;
// Illustrative floor-to-floor heights (meters) and story counts, not zoning defaults.
export const PROPOSAL_USES = {
    residential: { label: 'Residential', floors: [{ use: 'residential', stories: 12, floorHeight: 3.2 }] },
    office: { label: 'Office', floors: [{ use: 'office', stories: 18, floorHeight: 4 }] },
    mixedUse: { label: 'Mixed-use', floors: [{ use: 'retail', stories: 2, floorHeight: 4.5 }, { use: 'residential', stories: 12, floorHeight: 3.2 }] },
} as const;
export type ProposalUse = keyof typeof PROPOSAL_USES;
export type ProposalBlock = {
    use: 'retail' | 'residential' | 'office';
    stories: number;
    floorHeight: number;
    /** Width and depth as percentages of the original footprint bounds. */
    width: number;
    depth: number;
};

export function defaultBlocks(use: ProposalUse): ProposalBlock[] {
    return PROPOSAL_USES[use].floors.map((floor, index) => ({ ...floor, width: index ? 75 : 100, depth: index ? 75 : 100 }));
}
export type ImpactView = 'existing' | 'proposed' | 'difference';
export type VisibilityChange = { id: string; existing: number; proposed: number; delta: number };
/** Only absolute changes strictly greater than this many percentage points count as impacts. */
export const IMPACT_CHANGE_THRESHOLD = 1;

export function buildingId(feature: Feature | undefined): string | undefined {
    const id = feature?.properties?.building_id ?? feature?.id;
    return typeof id === 'number' || (typeof id === 'string' && id !== '') ? String(id) : undefined;
}

/** Builds a vertical stack; each upper plate is clipped to the supporting plate. */
export function buildProposal(site: Feature, use: ProposalUse, blocks = defaultBlocks(use)): Feature<GeometryCollection> {
    const parts = buildingParts(site);
    const ground = parts.filter(part => part.base === 0 && part.area > 0).map(part => part.geometry);
    if (!ground.length) throw new Error('This site does not have a usable ground footprint.');
    if (!parts.some(part => part.area > 0 && Number.isFinite(part.height) && part.height > part.base)) {
        throw new Error('This site needs a building height for the baseline.');
    }
    if (!blocks.length || blocks.length > 6) throw new Error('A proposal needs one to six blocks.');
    const geometries: GeometryCollection['geometries'] = [];
    const heights: { geometryIndex: number; min_height: number; height: number }[] = [];
    const bounds = computeBoundingBox({ type: 'GeometryCollection', geometries: ground })!;
    const cx = (bounds.minLon + bounds.maxLon) / 2, cy = (bounds.minLat + bounds.maxLat) / 2;
    const xy = (ring: Position[]) => ring.map(([x, y]): [number, number] => [x, y]);
    // Use the original ground components for the base. Union their polygons only when clipping upper blocks.
    const polygons = ground.flatMap(geom => {
        if (geom.type === 'Polygon') return [geom.coordinates.map(xy)];
        if (geom.type === 'MultiPolygon') return geom.coordinates.map(poly => poly.map(xy));
        const rings = geom.type === 'LineString' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates : [];
        return rings.filter(ring => ring.length >= 3).map(ring => [xy(ring)]);
    });
    let plate: ReturnType<typeof union> | undefined;
    let top = 0;
    for (const [i, block] of blocks.entries()) {
        const { stories, floorHeight, width, depth } = block;
        if (!Number.isInteger(stories) || stories < 1 || stories > 100 || !Number.isFinite(floorHeight) || floorHeight < 2.5 || floorHeight > 8) {
            throw new Error(`Block ${i + 1}: enter 1–100 whole stories and a floor height of 2.5–8 m.`);
        }
        if (![width, depth].every(value => Number.isFinite(value) && value >= 10 && value <= 100) || (!i && (width !== 100 || depth !== 100))) {
            throw new Error(`Block ${i + 1}: width and depth must be 10–100%; the base must use the full footprint.`);
        }
        const previous = blocks[i - 1];
        if (previous && (width > previous.width || depth > previous.depth)) {
            throw new Error(`Block ${i + 1} cannot be wider or deeper than the block below it.`);
        }
        const base = top;
        top += stories * floorHeight;
        if (!i) {
            for (const geometry of ground) {
                heights.push({ geometryIndex: geometries.length, min_height: base, height: top });
                geometries.push(geometry);
            }
            continue;
        }
        plate ??= polygons.length ? union(polygons) : [];
        const dx = (bounds.maxLon - bounds.minLon) * width / 200;
        const dy = (bounds.maxLat - bounds.minLat) * depth / 200;
        plate = intersection(plate, [[[cx - dx, cy - dy], [cx + dx, cy - dy], [cx + dx, cy + dy], [cx - dx, cy + dy], [cx - dx, cy - dy]]]);
        if (!plate.length) throw new Error(`Block ${i + 1} has no supported footprint. Increase its plate width or depth.`);
        heights.push({ geometryIndex: geometries.length, min_height: base, height: top });
        geometries.push({ type: 'MultiPolygon', coordinates: plate });
    }
    return { type: 'Feature', id: site.id, geometry: { type: 'GeometryCollection', geometries }, properties: {
        building_id: site.properties?.building_id ?? site.id,
        parts: heights,
    } };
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

export function impactScene(buildings: FeatureCollection, siteId: string, targetId: string, proposal: Feature) {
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
    const proposed = { ...existing, features: existing.features.map(feature => buildingId(feature) === siteId ? proposal : feature) };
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

export async function computeImpact(buildings: FeatureCollection, siteId: string, targetId: string, proposal: Feature): Promise<VisibilityChange[]> {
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
