import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureCollection } from 'geojson';
import { createCoordinateTransform, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';

const render = vi.hoisted(() => vi.fn());
vi.mock('@urban-toolkit/autk-compute', () => ({ ComputeRender: class { run = render; }, ComputeGpgpu: class {} }));
import { computeSkyImpact, nearbyRoads, ROAD_IMPACT_ID } from '../../src/urbane/sky-impact';

const site: Feature = { type: 'Feature', properties: { building_id: 'site', height: 30 }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]].map(([x, y]) => [-8230000 + x, 4940000 + y])] } };
const neighbor: Feature = { ...site, properties: { building_id: 'neighbor', height: 60 } };
const buildings: FeatureCollection = { type: 'FeatureCollection', features: [site, neighbor] };
const proposal: Feature = { ...site, properties: { ...site.properties, height: 90 } };
const baseline: FeatureCollection = { type: 'FeatureCollection', features: [100, 200, 300, 5000].map((x, i) => ({
    type: 'Feature', id: 'duplicate-way', properties: { compute: { skyViewFactor: [0.5, 0.25, 0.75, 0.5][i] } },
    geometry: { type: 'LineString', coordinates: [[-8230000 + x, 4940000], [-8230000 + x, 4940010]] },
})) };

beforeEach(() => { render.mockReset(); });

describe('Urbane road sky-exposure impact', () => {
    it('keeps complete nearby segments with unique baseline-row identities without changing the baseline', () => {
        const roads = nearbyRoads(baseline, site);
        expect(roads.features).toHaveLength(3);
        expect(roads.features.map(feature => feature.properties?.[ROAD_IMPACT_ID])).toEqual(['0', '1', '2']);
        expect(roads.features[0].geometry).toBe(baseline.features[0].geometry);
        expect(baseline.features[0].properties).not.toHaveProperty(ROAD_IMPACT_ID);
    });

    it('limits samples to 300 physical meters from the footprint, including boundary samples but excluding bounding-box corners', () => {
        const project = createCoordinateTransform('EPSG:32618', DEFAULT_WORKSPACE_CRS);
        const footprint: Feature = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [
            [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]].map(([x, y]) => project([584000 + x, 4507000 + y])),
        ] } };
        const roads: FeatureCollection = { type: 'FeatureCollection', features: [[399, 50], [400, 50], [401, 50], [350, 350], [310, 310]].map(([x, y]) => ({
            type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [project([584000 + x, 4507000 + y - 1]), project([584000 + x, 4507000 + y + 1])] },
        })) };
        expect(nearbyRoads(roads, footprint).features.map(feature => feature.properties?.[ROAD_IMPACT_ID])).toEqual(['0', '1', '4']);
    });

    it('measures the footprint itself rather than filling courtyard holes or gaps between disconnected parts', () => {
        const project = createCoordinateTransform('EPSG:32618', DEFAULT_WORKSPACE_CRS);
        const ring = (min: number, max: number) => [[min, min], [max, min], [max, max], [min, max], [min, min]]
            .map(([x, y]) => project([584000 + x, 4507000 + y]));
        const roads: FeatureCollection = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
            geometry: { type: 'LineString', coordinates: [project([584499, 4507500]), project([584501, 4507500])] },
        }] };
        const courtyard: Feature = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring(0, 1000), ring(100, 900)] } };
        expect(nearbyRoads(roads, courtyard).features).toHaveLength(0);
        const disconnected: Feature = { ...courtyard, geometry: { type: 'MultiPolygon', coordinates: [[ring(0, 10)], [ring(1000, 1010)]] } };
        expect(nearbyRoads(roads, disconnected).features).toHaveLength(0);
    });

    it('computes only the proposed scene with matching baseline sampling and reports losses, gains, and unchanged segments', async () => {
        const roads = nearbyRoads(baseline, site);
        const original = JSON.stringify({ buildings, roads });
        render.mockImplementation(async ({ viewpoints }: { viewpoints: { collection: FeatureCollection } }) => ({
            ...viewpoints.collection, features: viewpoints.collection.features.map((feature, i) => ({
                ...feature, properties: { ...feature.properties, compute: { render: { classes: { sky: [0.25, 0.5, 0.75][i] } } } },
            })).reverse(),
        }));
        const changes = await computeSkyImpact(buildings, 'site', proposal, roads);
        expect(changes).toEqual([
            { id: '0', existing: 50, proposed: 25, delta: -25 },
            { id: '1', existing: 25, proposed: 50, delta: 25 },
            { id: '2', existing: 75, proposed: 75, delta: 0 },
        ]);
        expect(render).toHaveBeenCalledTimes(1);
        expect(render.mock.calls[0][0]).toMatchObject({
            layers: [{ id: 'table_osm_buildings', type: 'buildings', collection: { features: [proposal, neighbor] } }],
            viewpoints: { sampling: { directions: 1, pitchDeg: 90 } },
            aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' }, tileSize: 64,
        });
        const viewpoints = render.mock.calls[0][0].viewpoints.collection;
        expect(viewpoints.features.every((feature: Feature) => feature.geometry.type === 'Point')).toBe(true);
        expect(roads.features.every(feature => feature.geometry.type === 'LineString')).toBe(true);
        expect(JSON.stringify({ buildings, roads })).toBe(original);
    });

    it('rejects missing results and missing baselines instead of treating them as zero', async () => {
        const roads = nearbyRoads(baseline, site);
        render.mockResolvedValue({ ...roads, features: [] });
        await expect(computeSkyImpact(buildings, 'site', proposal, roads)).rejects.toThrow(/incomplete/);
        render.mockResolvedValue({ ...roads, features: roads.features.map((feature, index) => ({ ...feature, id: index,
            properties: { ...feature.properties, compute: { render: { classes: { sky: 0.5 } } } },
        })) });
        const missing = { ...roads, features: roads.features.map(feature => ({ ...feature, properties: { [ROAD_IMPACT_ID]: feature.properties?.[ROAD_IMPACT_ID] } })) };
        await expect(computeSkyImpact(buildings, 'site', proposal, missing)).rejects.toThrow(/baseline/);
    });

    it('rejects invalid GPU values instead of inventing losses or gains', async () => {
        const roads = nearbyRoads(baseline, site);
        for (const sky of [undefined, NaN, -0.1, 1.1]) {
            render.mockResolvedValue({ ...roads, features: roads.features.map((feature, index) => ({ ...feature, id: index,
                properties: { ...feature.properties, compute: { render: { classes: { sky } } } },
            })) });
            await expect(computeSkyImpact(buildings, 'site', proposal, roads)).rejects.toThrow(/valid sky-exposure/);
        }
    });

    it('rejects empty surroundings, missing sites, and GPU failures', async () => {
        await expect(computeSkyImpact(buildings, 'site', proposal, { ...baseline, features: [] })).rejects.toThrow(/No road/);
        await expect(computeSkyImpact(buildings, 'missing', proposal, baseline)).rejects.toThrow(/site is missing/);
        render.mockRejectedValue(new Error('GPU failed'));
        await expect(computeSkyImpact(buildings, 'site', proposal, nearbyRoads(baseline, site))).rejects.toThrow('GPU failed');
    });
});
