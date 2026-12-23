import type { FeatureCollection } from 'geojson';

export function rows(ids: number[]): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        features: ids.map((autkId, i) => ({
            type: 'Feature',
            autkId,
            geometry: null,
            properties: { key: [1, '1', 1][i], v: i },
        })),
    };
}
