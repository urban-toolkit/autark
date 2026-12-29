import { normalizeBuildingFeature, resolveBuildingParts } from '@urban-toolkit/autk-core';
import type { BuildingPartProperties } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry } from 'geojson';

export const CHICAGO_AREA = { geocodeArea: 'Chicago', areas: ['Loop', 'Near South Side'] };
export const CHICAGO_PBF = 'shadows-chicago.osm.pbf';
export const CHICAGO_TIME_ZONE = 'America/Chicago';
/** Exact boundary=administrative Manhattan in the local PBF. */
export const MANHATTAN_AREA = { geocodeArea: 'New York', areas: ['Manhattan'] };
export const MANHATTAN_PBF = 'mnt-administrative-geocode-coastlines.osm.pbf';
export const MANHATTAN_CENTER: [number, number] = [-73.9712, 40.7831];
export const MANHATTAN_SHADOW_CRS = 'EPSG:32618';
export const MANHATTAN_TIME_ZONE = 'America/New_York';

/**
 * Fill unusable part heights with reproducible bounded variation around the mean
 * maximum valid top height per building. Variation is at most 25% of the mean or
 * one observed standard deviation, whichever is smaller. Elevated parts whose
 * base exceeds the estimate receive the estimate as thickness.
 */
export function fillMissingBuildingHeights(collection: FeatureCollection): {
    collection: FeatureCollection;
    averageHeight: number;
    standardDeviation: number;
    estimatedBuildings: number;
    estimatedParts: number;
} {
    const resolved = collection.features.map(feature =>
        resolveBuildingParts(feature).map(({ geometryIndex, wall, baseMeters }) => ({
            geometryIndex,
            base: baseMeters,
            top: wall.status === 'valid' ? wall.topMeters : 0,
        })),
    );
    const measured = resolved.flatMap((parts) => {
        const valid = parts.filter((part) => part.top > 0).map((part) => part.top);
        return valid.length ? [Math.max(...valid)] : [];
    });
    if (!measured.length)
        throw new Error('Cannot estimate building heights: no usable building heights in the loaded area.');
    const averageHeight = measured.reduce((sum, value) => sum + value, 0) / measured.length;
    const standardDeviation = Math.sqrt(
        measured.reduce((sum, value) => sum + (value - averageHeight) ** 2, 0) / measured.length,
    );
    const variation = Math.min(averageHeight * 0.25, standardDeviation);
    const uniform = (key: string) => {
        let hash = 2166136261;
        for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
        hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
        hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
        return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
    };
    let estimatedBuildings = 0;
    let estimatedParts = 0;
    const features = collection.features.map((feature, index) => {
        const parts = resolved[index];
        // A height estimate cannot repair an invalid base.
        const needsEstimate = (part: typeof parts[number]) => part.top <= 0 && Number.isFinite(part.base);
        if (!parts.some(needsEstimate)) return feature;
        const metadata = new Map(
            ((feature.properties?.parts ?? []) as BuildingPartProperties[]).map(part => [part.geometryIndex, part]),
        );
        const key = String(feature.properties?.building_id ?? feature.id ?? index);
        const estimate = averageHeight + variation * (2 * uniform(key) - 1);
        estimatedBuildings++;
        return {
            ...feature,
            properties: {
                ...feature.properties,
                parts: parts.map(resolvedPart => {
                    const { geometryIndex, base } = resolvedPart;
                    const part = metadata.get(geometryIndex) ?? { geometryIndex };
                    if (!needsEstimate(resolvedPart)) return part;
                    estimatedParts++;
                    return { ...part, height: base < estimate ? estimate : base + estimate };
                }),
            },
        };
    });
    return {
        collection: { ...collection, features },
        averageHeight,
        standardDeviation,
        estimatedBuildings,
        estimatedParts,
    };
}

/** Exclude OSM pillars while preserving feature IDs and retained part metadata. */
export function filterPillars(collection: FeatureCollection): {
    collection: FeatureCollection;
    filteredBuildings: number;
    filteredParts: number;
} {
    let filteredBuildings = 0;
    let filteredParts = 0;
    const features = collection.features.flatMap((feature) => {
        const normalized = normalizeBuildingFeature(feature);
        const metadata = new Map(
            (normalized.properties!.parts as BuildingPartProperties[]).map((part) => [part.geometryIndex, part]),
        );
        const geometries: Geometry[] = [];
        const parts: BuildingPartProperties[] = [];
        normalized.geometry.geometries.forEach((geometry, index) => {
            const part = metadata.get(index);
            if ((part?.man_made ?? normalized.properties?.man_made) === 'pillar') {
                filteredParts++;
                return;
            }
            if (part) parts.push({ ...part, geometryIndex: geometries.length });
            geometries.push(geometry);
        });
        if (!geometries.length) {
            filteredBuildings++;
            return [];
        }
        if (geometries.length === normalized.geometry.geometries.length) return [feature];
        return [
            {
                ...normalized,
                geometry: { type: 'GeometryCollection' as const, geometries },
                properties: { ...normalized.properties, parts },
            },
        ];
    });
    return { collection: { ...collection, features }, filteredBuildings, filteredParts };
}
