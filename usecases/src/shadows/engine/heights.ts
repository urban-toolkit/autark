import { normalizeBuildingFeature } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import type { BuildingPartProperties } from '@urban-toolkit/autk-core';

const HEIGHT_KEYS = ['height', 'building:height', 'levels', 'building:levels'] as const;
const MIN_KEYS = ['min_height', 'min_level', 'building:min_level'] as const;

/** Resolve heights with the same tag precedence and floor height as TriangulatorBuildings. */
function heights(props: Record<string, unknown>): [number, number] {
    const number = (value: unknown) => {
        const parsed = parseFloat(String(value));
        return Number.isFinite(parsed) ? parsed : 0;
    };
    const top = 'height' in props ? number(props.height) : 'building:height' in props ? number(props['building:height'])
        : 'levels' in props ? number(props.levels) * 3.4 : number(props['building:levels']) * 3.4;
    const base = 'min_height' in props ? number(props.min_height)
        : 'min_level' in props && number(props.min_level) >= 0 ? number(props.min_level) * 3.4
            : 'building:min_level' in props ? number(props['building:min_level']) * 3.4 : 0;
    return [base, top];
}

/**
 * Fill unusable part heights with reproducible bounded variation around the mean
 * maximum valid top height per building. Variation is at most 25% of the mean or
 * one observed standard deviation, whichever is smaller. Elevated parts whose
 * base exceeds the estimate receive the estimate as thickness.
 */
export function fillMissingBuildingHeights(collection: FeatureCollection): {
    collection: FeatureCollection; averageHeight: number; standardDeviation: number; estimatedBuildings: number; estimatedParts: number;
} {
    const resolved = collection.features.map(feature => {
        const normalized = normalizeBuildingFeature(feature);
        const { parts, ...root } = normalized.properties!;
        const metadata = new Map((parts as BuildingPartProperties[]).map(part => [part.geometryIndex, part]));
        return normalized.geometry.geometries.map((_, geometryIndex) => {
            const part = metadata.get(geometryIndex) ?? { geometryIndex };
            const effective: Record<string, unknown> = { ...root, ...part };
            for (const keys of [HEIGHT_KEYS, MIN_KEYS]) {
                if (keys.some(key => Object.prototype.hasOwnProperty.call(part, key))) {
                    for (const key of keys) if (!Object.prototype.hasOwnProperty.call(part, key)) delete effective[key];
                }
            }
            const [base, top] = heights(effective);
            return { part, base, top, valid: top > base && top > 0 };
        });
    });
    const measured = resolved.flatMap(parts => {
        const valid = parts.filter(part => part.valid).map(part => part.top);
        return valid.length ? [Math.max(...valid)] : [];
    });
    if (!measured.length) throw new Error('Cannot estimate building heights: no usable building heights in the loaded area.');
    const averageHeight = measured.reduce((sum, value) => sum + value, 0) / measured.length;
    const standardDeviation = Math.sqrt(measured.reduce((sum, value) => sum + (value - averageHeight) ** 2, 0) / measured.length);
    const variation = Math.min(averageHeight * 0.25, standardDeviation);
    const uniform = (key: string) => {
        let hash = 2166136261;
        for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
        hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
        hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
        return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
    };
    let estimatedBuildings = 0; let estimatedParts = 0;
    const features = collection.features.map((feature, index) => {
        const parts = resolved[index];
        if (parts.every(part => part.valid)) return feature;
        estimatedBuildings++;
        return { ...feature, properties: { ...feature.properties, parts: parts.map(({ part, base, valid }) => {
            if (valid) return part;
            estimatedParts++;
            const key = String(feature.properties?.building_id ?? feature.id ?? index);
            const estimate = averageHeight + variation * (2 * uniform(key) - 1);
            return { ...part, height: base < estimate ? estimate : base + estimate };
        }) } };
    });
    return { collection: { ...collection, features }, averageHeight, standardDeviation, estimatedBuildings, estimatedParts };
}
