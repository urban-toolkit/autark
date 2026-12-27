import { ensureAutkIds, type IdentifiedCollection } from '@urban-toolkit/autk-core';
import type { Vector3 } from '@urban-toolkit/autk-compute';
import type { FeatureCollection, Point } from 'geojson';
import { points } from './downtown';
import { sample } from './street-samples';

// Five vertices per shore from the district's OSM water=sea boundary in UTM 18N.
// The preparation script verifies these coordinates against the projected import.
export const shores: Record<string, Vector3[]> = {
    'East River': [
        [584034.75, 4506418.73, 0], [583941.06, 4506357.89, 0], [583841.95, 4506275.54, 0],
        [583708.93, 4506148.57, 0], [583686.66, 4506104.13, 0],
    ],
    'Hudson River': [
        [582939.19, 4507147.97, 0], [582921.37, 4507047.98, 0], [582915.08, 4507012.72, 0],
        [582883.86, 4506835.98, 0], [582887.59, 4506710.51, 0],
    ],
    'The Battery': [
        [583000.34, 4506270.05, 0], [583052, 4506189.29, 0], [583119.47, 4506101.23, 0],
        [583211.7, 4506032.2, 0], [583288.06, 4505986.54, 0],
    ],
};

export function streetObservers(roads: IdentifiedCollection<FeatureCollection>) {
    const observers: FeatureCollection<Point> = { type: 'FeatureCollection', features: [] };
    for (const road of roads.features) {
        const p = road.properties;
        if (!p?.name || p.tunnel || p.bridge || Number(p.layer ?? 0) !== 0 || p.highway?.startsWith('motorway')) continue;
        const samples: number[][] = [];
        sample(road.geometry, samples);
        for (const point of points(samples).features) {
            point.properties = { name: p.name, sourceAutkIds: [road.autkId] };
            observers.features.push(point);
        }
    }
    return ensureAutkIds(observers);
}
