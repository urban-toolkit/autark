import type { Feature, FeatureCollection } from 'geojson';
import { computeRoadSkyView } from './compute';
import { computeOrigin, createCoordinateTransform, DEFAULT_WORKSPACE_CRS, normalizeBuildingFeature } from '@urban-toolkit/autk-core';
import { buildingId } from './impact';
import { roadViewpoints } from './roads';
import type { VisibilityChange } from './impact';

/** Transient IDs use baseline row positions, not potentially duplicated OSM way IDs. */
export const ROAD_IMPACT_ID = 'urbaneRoadId';
export const ROAD_IMPACT_RADIUS_METERS = 300;
const toMeters = createCoordinateTransform(DEFAULT_WORKSPACE_CRS, 'EPSG:32618');

/** Selects road samples within 300 ground meters of the site footprint, not a Mercator bounding box. */
export function nearbyRoads(baseline: FeatureCollection, site: Feature): FeatureCollection {
    const polygons = normalizeBuildingFeature(site).geometry.geometries.flatMap(geometry => {
        if (geometry.type === 'Polygon') return [geometry.coordinates];
        if (geometry.type === 'MultiPolygon') return geometry.coordinates;
        if (geometry.type === 'LineString') return [[geometry.coordinates]];
        if (geometry.type === 'MultiLineString') return geometry.coordinates.map(ring => [ring]);
        return [];
    }).map(polygon => polygon.map(ring => ring.map(point => toMeters(point))));
    if (!polygons.length) throw new Error('The site needs a usable footprint for road sky exposure.');
    const viewpoints = roadViewpoints(baseline);
    const features = baseline.features.flatMap((feature, index) => {
        const geometry = viewpoints.features[index].geometry;
        if (geometry.type !== 'Point') throw new Error('Road sky exposure requires point samples.');
        const [x, y] = toMeters(geometry.coordinates);
        let distanceSquared = Infinity;
        for (const polygon of polygons) {
            let inside = false;
            for (const ring of polygon) {
                for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                    const [ax, ay] = ring[j], [bx, by] = ring[i];
                    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
                    const dx = bx - ax, dy = by - ay;
                    const t = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
                    distanceSquared = Math.min(distanceSquared, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
                }
            }
            if (inside) distanceSquared = 0;
        }
        if (distanceSquared > ROAD_IMPACT_RADIUS_METERS ** 2 + 1e-5) return [];
        return [{ ...feature, properties: { ...feature.properties, [ROAD_IMPACT_ID]: String(index) } }];
    });
    return { type: 'FeatureCollection', features };
}

/** Reuses the startup baseline and changes only the development site in the full occluder scene. */
export async function computeSkyImpact(buildings: FeatureCollection, siteId: string, proposal: Feature | null, roads: FeatureCollection): Promise<VisibilityChange[]> {
    if (!roads.features.length) throw new Error('No road segments are available around this site.');
    if (!buildings.features.some(feature => buildingId(feature) === siteId)) throw new Error('The development site is missing from the building scene.');
    const proposed = {
        ...buildings,
        features: proposal === null
            ? buildings.features.filter(feature => buildingId(feature) !== siteId)
            : buildings.features.map(feature => buildingId(feature) === siteId ? proposal : feature),
    };
    const result = await computeRoadSkyView(proposed, roads, computeOrigin(buildings));
    const after = new Map<string, number>();
    for (const feature of result.features) {
        const id = feature.properties?.[ROAD_IMPACT_ID];
        const value = feature.properties?.compute?.skyViewFactor;
        if (typeof id !== 'string' || after.has(id) || typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
            throw new Error('Road sky exposure returned an invalid or duplicate segment result.');
        }
        after.set(id, value);
    }
    return roads.features.map(feature => {
        const id = feature.properties?.[ROAD_IMPACT_ID];
        const before = feature.properties?.compute?.skyViewFactor;
        const next = after.get(id);
        if (typeof id !== 'string' || typeof before !== 'number' || !Number.isFinite(before) || before < 0 || before > 1 || next === undefined) {
            throw new Error('A road segment is missing a valid baseline or proposed sky exposure.');
        }
        return { id, existing: before * 100, proposed: next * 100, delta: (next - before) * 100 };
    });
}
