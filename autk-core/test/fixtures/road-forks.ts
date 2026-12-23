import type { Feature, FeatureCollection, LineString } from 'geojson';

function road(highway: string, coordinates: number[][]): Feature<LineString> {
    return { type: 'Feature', properties: { highway }, geometry: { type: 'LineString', coordinates } };
}

// Find nearby features, translated to the trunk junction at (-8239324.96, 4941715).
export const roadForks: FeatureCollection<LineString> = {
    type: 'FeatureCollection',
    features: [
        road('trunk', [[5.57, 31.69], [0, 0]]),
        road('trunk', [[0, 0], [-8.47, -23.39]]),
        road('motorway_link', [[0, 0], [1.76, -28.06], [1.14, -42.26]]),
        road('service', [[1.76, -28.06], [5.76, -19.76]]),
    ],
};

export const forkSamples = [[5, -1.3], [3.9, -27.7]];
