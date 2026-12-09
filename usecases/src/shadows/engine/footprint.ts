import { normalizeBuildingFeature } from '@urban-toolkit/autk-core';
import type { BuildingPartProperties } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry } from 'geojson';

/** Exclude OSM pillars while preserving feature IDs and retained part metadata. */
export function filterPillars(collection: FeatureCollection): {
    collection: FeatureCollection; filteredBuildings: number; filteredParts: number;
} {
    let filteredBuildings = 0; let filteredParts = 0;
    const features = collection.features.flatMap(feature => {
        const normalized = normalizeBuildingFeature(feature);
        const metadata = new Map((normalized.properties!.parts as BuildingPartProperties[]).map(part => [part.geometryIndex, part]));
        const geometries: Geometry[] = [];
        const parts: BuildingPartProperties[] = [];
        normalized.geometry.geometries.forEach((geometry, index) => {
            const part = metadata.get(index);
            if ((part?.man_made ?? normalized.properties?.man_made) === 'pillar') { filteredParts++; return; }
            if (part) parts.push({ ...part, geometryIndex: geometries.length });
            geometries.push(geometry);
        });
        if (!geometries.length) { filteredBuildings++; return []; }
        if (geometries.length === normalized.geometry.geometries.length) return [feature];
        return [{ ...normalized, geometry: { type: 'GeometryCollection' as const, geometries }, properties: { ...normalized.properties, parts } }];
    });
    return { collection: { ...collection, features }, filteredBuildings, filteredParts };
}
