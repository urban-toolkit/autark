import type { Feature, Geometry, GeometryCollection } from 'geojson';
import { acceptsGeometry } from './utils-layer';

/** An independent point or null row has no footprint. Indexed parts must still validate. */
export function isBuildingCandidate(feature: Feature<Geometry | null>): boolean {
    const parts = feature.properties?.parts;
    if (parts != null && (!Array.isArray(parts) || parts.length)) return true;
    return !!feature.geometry && acceptsGeometry('buildings', feature.geometry);
}

/** Attributes of one building part; coordinates exist only in the feature geometry. */
export interface BuildingPartProperties {
    geometryIndex: number;
    [key: string]: unknown;
}

/**
 * Normalizes one building to its original component geometries and explicit part indices.
 * Does not union, repair, clone coordinates, or group independent features.
 * Every `parts` entry must specify its component's `geometryIndex`.
 *
 * @param feature A building feature with polygonal or ring geometry.
 * @returns A new feature/properties object; component geometries retain their original references.
 * @throws If geometry, metadata or component indices are unsupported or ambiguous.
 */
export function normalizeBuildingFeature(feature: Feature<Geometry | null>): Feature<GeometryCollection> {
    const geometry = feature.geometry;
    const context = `Building ${String(feature.id ?? '(without id)')}`;
    if (!geometry) throw new Error(`${context}: missing geometry`);
    const geometries = geometry.type === 'GeometryCollection' ? geometry.geometries : [geometry];
    for (const part of geometries) {
        if (part.type === 'GeometryCollection') throw new Error(`${context}: nested GeometryCollection is not supported`);
        if (!['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString'].includes(part.type)) {
            throw new Error(`${context}: unsupported part geometry ${part.type}`);
        }
    }

    const metadata = feature.properties?.parts ?? [];
    if (!Array.isArray(metadata)) throw new Error(`${context}: parts must be an array`);
    const seen = new Set<number>();
    const parts: BuildingPartProperties[] = metadata.map((part, i) => {
        if (!part || typeof part !== 'object' || Array.isArray(part)) {
            throw new Error(`${context}: invalid part metadata at index ${i}`);
        }
        const index = part.geometryIndex;
        if (!Number.isInteger(index) || index < 0 || index >= geometries.length || seen.has(index)) {
            throw new Error(`${context}: invalid or duplicate geometryIndex ${String(index)}`);
        }
        seen.add(index);
        return { ...part, geometryIndex: index };
    });

    return {
        ...feature,
        geometry: { type: 'GeometryCollection', geometries },
        properties: { ...feature.properties, parts },
    };
}

const FLOOR_METERS = 3.4;
const TOP_TAGS = ['height', 'building:height', 'levels', 'building:levels'];
const BASE_TAGS = ['min_height', 'min_level', 'building:min_level'];

function hasTagValue(value: unknown): boolean {
    return value != null && (typeof value !== 'string' || value.trim() !== '');
}

/**
 * Resolves original building components and their effective rendering attributes.
 * Parts inherit common attributes; alternative height/level tags override as a group.
 * Coordinates remain referenced, not copied. All renderers use the same association.
 */
export function getBuildingParts(feature: Feature<Geometry | null>): Array<{
    geometry: Geometry;
    geometryIndex: number;
    properties: Record<string, unknown>;
}> {
    const normalized = normalizeBuildingFeature(feature);
    const { parts, ...buildingProps } = normalized.properties!;
    const byIndex = new Map<number, BuildingPartProperties>(parts.map((part: BuildingPartProperties) => [part.geometryIndex, part]));
    return normalized.geometry.geometries.map((geometry, geometryIndex) => {
        const attributes = byIndex.get(geometryIndex);
        const properties: Record<string, unknown> = { ...buildingProps, ...attributes };
        if (attributes) {
            for (const keys of [TOP_TAGS, BASE_TAGS]) {
                const source = keys.some(key => hasTagValue(attributes[key])) ? attributes : buildingProps;
                for (const key of keys) {
                    if (key in source) properties[key] = source[key];
                    else delete properties[key];
                }
            }
        }
        return { geometry, geometryIndex, properties };
    });
}

/** Effective wall elevations before roof generation or visualization fallbacks. */
export type BuildingWall =
    | { status: 'valid'; baseMeters: number; topMeters: number; topTag: string; baseTag: string | null }
    | { status: 'missing' | 'invalid'; reason: string };

function tagMeters(properties: Record<string, unknown>, key: string): number {
    const value = Number.parseFloat(String(properties[key]));
    return key.includes('level') ? value * FLOOR_METERS : value;
}

/** Resolve inherited part attributes, retaining invalid and untagged parts for diagnostics. */
export function resolveBuildingParts(feature: Feature<Geometry | null>) {
    if (!isBuildingCandidate(feature)) return [];
    return getBuildingParts(feature).map(part => {
        const { properties } = part;
        const topTag = TOP_TAGS.find(key => hasTagValue(properties[key]));
        const baseTag = BASE_TAGS.find(key =>
            hasTagValue(properties[key]) && !(key === 'min_level' && tagMeters(properties, key) < 0)) ?? null;
        const baseMeters = baseTag ? tagMeters(properties, baseTag) : 0;
        const topMeters = topTag ? tagMeters(properties, topTag) : NaN;
        let wall: BuildingWall;
        if (!Number.isFinite(baseMeters)) wall = { status: 'invalid', reason: 'Invalid wall base' };
        else if (!topTag) wall = { status: 'missing', reason: 'No height or levels tag' };
        else if (!Number.isFinite(topMeters) || topMeters <= baseMeters) {
            wall = { status: 'invalid', reason: 'Wall top must be finite and above the base' };
        } else {
            wall = { status: 'valid', baseMeters, topMeters, topTag, baseTag };
        }
        return { ...part, baseMeters, wall };
    });
}

/** Retain original polygon offsets for multipart buildings and ring-based footprints. */
export function buildingPolygons(geometry: Geometry) {
    switch (geometry.type) {
        case 'Polygon': return [geometry.coordinates];
        case 'MultiPolygon': return geometry.coordinates;
        case 'LineString': return [[geometry.coordinates]];
        case 'MultiLineString': return geometry.coordinates.map(ring => [ring]);
        default: throw new Error(`Unsupported building geometry: ${geometry.type}`);
    }
}
