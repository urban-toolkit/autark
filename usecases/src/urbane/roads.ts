import type { FeatureCollection, LineString, Position } from 'geojson';
import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';

export const ROAD_SEGMENT_METERS = 125;
export const ROAD_SEGMENT_MAX_METERS = 150;
// Manhattan's UTM zone measures ground distances, unlike scale-distorted Mercator map units.
const toMeters = createCoordinateTransform(DEFAULT_WORKSPACE_CRS, 'EPSG:32618');

/** Splits OSM linework at existing shared nodes and into balanced, approximately 125 m edges. */
export function segmentRoadNetwork(roads: FeatureCollection): FeatureCollection<LineString> {
    const lines = roads.features.flatMap((feature, sourceIndex) => {
        const geometry = feature.geometry;
        const parts = geometry.type === 'LineString' ? [geometry.coordinates]
            : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
        return parts.map((part, partIndex) => {
            const coordinates = part.filter((point, i) => !i || point[0] !== part[i - 1][0] || point[1] !== part[i - 1][1]);
            if (coordinates.some(point => !Number.isFinite(point[0]) || !Number.isFinite(point[1]))) throw new Error('Road coordinates must be finite.');
            return { feature, sourceIndex, partIndex, coordinates };
        }).filter(line => line.coordinates.length > 1);
    });
    const occurrences = new Map<string, number>();
    for (const { coordinates } of lines) for (const [x, y] of coordinates) {
        const key = `${x},${y}`;
        occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    }
    const features: FeatureCollection<LineString>['features'] = [];
    for (const { feature, sourceIndex, partIndex, coordinates } of lines) {
        let start = 0;
        for (let end = 1; end < coordinates.length; end++) {
            const point = coordinates[end];
            if (end < coordinates.length - 1 && occurrences.get(`${point[0]},${point[1]}`) === 1) continue;
            const path = coordinates.slice(start, end + 1);
            start = end;
            const metric = path.map(point => toMeters(point));
            const lengths = metric.slice(1).map((point, i) => Math.hypot(point[0] - metric[i][0], point[1] - metric[i][1]));
            const length = lengths.reduce((sum, value) => sum + value, 0);
            if (!length) continue;
            const count = Math.max(1, Math.round(length / ROAD_SEGMENT_METERS), Math.ceil(length / ROAD_SEGMENT_MAX_METERS));
            const step = length / count;
            let edge: Position[] = [path[0]];
            let traversed = 0;
            let cut = 1;
            for (let i = 1; i < path.length; i++) {
                while (cut < count && cut * step <= traversed + lengths[i - 1]) {
                    const fraction = (cut * step - traversed) / lengths[i - 1];
                    const at = path[i - 1].map((value, axis) => value + ((path[i][axis] ?? value) - value) * fraction);
                    edge.push(at);
                    const id = `road:${sourceIndex}:${partIndex}:${end}:${cut}`;
                    features.push({ type: 'Feature', id, properties: { ...feature.properties, roadSegmentId: id, roadSourceId: feature.id ?? sourceIndex, roadLengthMeters: step },
                        geometry: { type: 'LineString', coordinates: edge } });
                    edge = [at];
                    cut++;
                }
                if (edge[edge.length - 1][0] !== path[i][0] || edge[edge.length - 1][1] !== path[i][1]) edge.push(path[i]);
                traversed += lengths[i - 1];
            }
            const id = `road:${sourceIndex}:${partIndex}:${end}:${count}`;
            features.push({ type: 'Feature', id, properties: { ...feature.properties, roadSegmentId: id, roadSourceId: feature.id ?? sourceIndex, roadLengthMeters: step },
                geometry: { type: 'LineString', coordinates: edge } });
        }
    }
    return { type: 'FeatureCollection', features };
}

/** Uses an on-road arc-length midpoint, not a polyline centroid that may lie off the street. */
export function roadViewpoints(roads: FeatureCollection): FeatureCollection {
    return { type: 'FeatureCollection', features: roads.features.map((feature, index) => {
        if (feature.geometry.type !== 'LineString' || feature.geometry.coordinates.length < 2) throw new Error('Sky exposure requires segmented road LineStrings.');
        const path = feature.geometry.coordinates;
        const metric = path.map(point => toMeters(point));
        const lengths = metric.slice(1).map((point, i) => Math.hypot(point[0] - metric[i][0], point[1] - metric[i][1]));
        let remaining = lengths.reduce((sum, value) => sum + value, 0) / 2;
        for (let i = 1; i < path.length; i++) {
            if (remaining <= lengths[i - 1] && lengths[i - 1] > 0) {
                const fraction = remaining / lengths[i - 1];
                const x = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * fraction;
                const y = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * fraction;
                return { ...feature, id: index, geometry: { type: 'Point', coordinates: [x, y, 1.5] } };
            }
            remaining -= lengths[i - 1];
        }
        throw new Error('Road segments must have a nonzero length.');
    }) };
}
