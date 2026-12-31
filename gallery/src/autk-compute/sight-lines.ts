import { computeBoundingBox, computeGeometryCentroid, ensureAutkIds, type IdentifiedCollection } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';
import { points } from './downtown';
import { sample } from './street-samples';

// OSM way 713565776 and antenna part 241029247. All coordinates are UTM 18N meters.
export const roof = 417;
export const antenna = 541;

export function sightLines(roads: IdentifiedCollection<FeatureCollection>, buildings: IdentifiedCollection<FeatureCollection>) {
    const tower = buildings.features.find(f => f.properties?.name === 'One World Trade Center');
    if (!tower) throw new Error('One World Trade Center is missing from the extract.');
    const [x, y] = computeGeometryCentroid(tower.geometry)!;
    // The tower is the destination, so its own walls must not block either ray.
    const neighbors = { ...buildings, features: buildings.features.filter(f => f.autkId !== tower.autkId) };
    const layers = [{ id: 'neighbors', type: 'buildings' as const, collection: neighbors }];
    const coordinateOrigin: [number, number] = [x, y];

    const observers: FeatureCollection<Point> = { type: 'FeatureCollection', features: [] };
    for (const road of roads.features) {
        const name = road.properties?.name;
        if (!name) continue;
        const positions: number[][] = [];
        sample(road.geometry, positions);
        for (const feature of points(positions).features) {
            feature.properties = { name, sourceAutkIds: [road.autkId] };
            observers.features.push(feature);
        }
    }
    const origins = ensureAutkIds(observers);
    // Start at the Church Street sample where the Oculus hides only the roof.
    const start = origins.features.find(f => {
        const [east, north] = f.geometry.coordinates;
        return f.properties?.name === 'Church Street' && Math.hypot(east - 583556.52, north - 4507144.78) < 1;
    });
    if (!start) throw new Error('The Church Street observation is missing.');
    return { tower, origins, start, scene: { layers, coordinateOrigin } };
}

// Keep whole buildings, including all their parts, for the standalone example.
export function sightCorridor(collection: FeatureCollection, [east, north]: number[], x: number, y: number) {
    return { ...collection, features: collection.features.filter(f => {
        const box = computeBoundingBox(f.geometry);
        return box && box.maxLon >= Math.min(x, east) && box.minLon <= Math.max(x, east) &&
            box.maxLat >= Math.min(y, north) && box.minLat <= Math.max(y, north);
    }) };
}
