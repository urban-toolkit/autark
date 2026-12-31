import { expect, it } from 'vitest';
import type { Feature, Geometry, Polygon } from 'geojson';
import { summarizeHeights } from '../../../../src/autk-map/building-height';

const footprint: Polygon = { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };

it('uses the highest valid part once per building and prefers a reported height on ties', () => {
    const building: Feature<Geometry> = {
        type: 'Feature',
        geometry: { type: 'GeometryCollection', geometries: [footprint, footprint, footprint] },
        properties: {
            height: '17 m',
            parts: [{ geometryIndex: 0, 'building:levels': 5 }, { geometryIndex: 2, height: 'invalid' }],
        },
    };
    expect(summarizeHeights([building])).toEqual({ reported: 1, estimated: 0, tallest: 17, average: 17, skipped: 1 });
});

it('excludes missing and invalid heights from both counts and the average', () => {
    const building = (properties: Record<string, unknown>): Feature<Polygon> =>
        ({ type: 'Feature', geometry: footprint, properties });
    const omitted = [building({}), building({ height: 3, min_height: 4 })];
    expect(summarizeHeights(omitted)).toEqual({ reported: 0, estimated: 0, tallest: null, average: null, skipped: 2 });
    expect(summarizeHeights([...omitted, building({ levels: 10 })])).toEqual({
        reported: 0, estimated: 1, tallest: 34, average: 34, skipped: 2,
    });
});
