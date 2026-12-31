import { resolveBuildingParts } from '@urban-toolkit/autk-core';
import type { Feature, Geometry } from 'geojson';

/** Count each building once. Prefer a reported height when two parts tie. */
export function buildingHeight(feature: Feature<Geometry | null>) {
    let tallest: { meters: number; estimated: boolean } | null = null;
    let skipped = 0;
    for (const { wall } of resolveBuildingParts(feature)) {
        if (wall.status !== 'valid') {
            skipped++;
            continue;
        }
        const estimated = wall.topTag === 'levels' || wall.topTag === 'building:levels';
        if (!tallest || wall.topMeters > tallest.meters || (wall.topMeters === tallest.meters && !estimated)) {
            tallest = { meters: wall.topMeters, estimated };
        }
    }
    return { tallest, skipped };
}

export function summarizeHeights(features: Feature<Geometry | null>[]) {
    const results = features.map(buildingHeight);
    const heights = results.flatMap(({ tallest }) => tallest ? [tallest] : []);
    const estimated = heights.filter(height => height.estimated).length;
    const meters = heights.map(height => height.meters);
    return {
        reported: heights.length - estimated,
        estimated,
        tallest: meters.length ? Math.max(...meters) : null,
        average: meters.length ? meters.reduce((a, b) => a + b, 0) / meters.length : null,
        skipped: results.reduce((sum, building) => sum + building.skipped, 0),
    };
}
