import { describe, expect, it } from 'vitest';
import type { FeatureCollection, LineString } from 'geojson';
import { getFeatureIds, createCoordinateTransform, DEFAULT_WORKSPACE_CRS } from '@urban-toolkit/autk-core';
import { roadViewpoints, segmentRoadNetwork } from '../../../../../src/urbane/src/data';

const toMap = createCoordinateTransform('EPSG:32618', DEFAULT_WORKSPACE_CRS);
const toMeters = createCoordinateTransform(DEFAULT_WORKSPACE_CRS, 'EPSG:32618');
const point = (x: number, y = 0) => toMap([584000 + x, 4507000 + y]);

describe('Urbane road network', () => {
    it('splits long OSM features into balanced 100–150 m ground-distance segments without changing the path', () => {
        const roads: FeatureCollection = { type: 'FeatureCollection', features: [{ type: 'Feature', id: 'osm-way',
            properties: { name: 'Broadway' }, geometry: { type: 'LineString', coordinates: [point(0), point(250), point(600)] } }] };
        const [parent] = getFeatureIds(roads);
        const original = JSON.stringify(roads);
        const network = segmentRoadNetwork(roads);
        expect(network.features).toHaveLength(5);
        const ids = new Set(network.features.map(feature => feature.id));
        expect(ids.size).toBe(5);
        const stitched = network.features.flatMap((feature, index) => index ? feature.geometry.coordinates.slice(1) : feature.geometry.coordinates);
        expect(stitched[0]).toEqual(point(0));
        expect(stitched.at(-1)).toEqual(point(600));
        expect(stitched).toContainEqual(point(250));
        for (const feature of network.features) {
            const path = feature.geometry.coordinates.map(p => toMeters(p));
            const length = path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - path[i][0], p[1] - path[i][1]), 0);
            expect(length).toBeGreaterThanOrEqual(100);
            expect(length).toBeLessThanOrEqual(150);
            expect(feature.properties?.name).toBe('Broadway');
            expect(feature.properties?.roadSourceId).toBe('osm-way');
        }
        expect(JSON.stringify(roads)).toBe(original);
        expect(network.features.every(f => f.properties?.sourceAutkId === parent)).toBe(true);
        const idsBySegment = getFeatureIds(network);
        expect(idsBySegment).not.toContain(parent);
        expect(getFeatureIds(roadViewpoints(network))).toEqual(idsBySegment);
        const next = segmentRoadNetwork(roads);
        expect(getFeatureIds(next).every(id => !idsBySegment.includes(id))).toBe(true);
        expect(next.features.map(f => f.geometry)).toEqual(network.features.map(f => f.geometry));
    });

    it('preserves shared junctions and short connectors, explodes multipart ways, and skips zero-length parts', () => {
        const roads: FeatureCollection = { type: 'FeatureCollection', features: [
            { type: 'Feature', id: 'same', properties: {}, geometry: { type: 'LineString', coordinates: [point(0), point(200), point(600)] } },
            { type: 'Feature', id: 'same', properties: {}, geometry: { type: 'MultiLineString', coordinates: [[point(200), point(200, 80)], [point(800), point(1000)], [point(900), point(900)]] } },
        ] };
        const network = segmentRoadNetwork(roads);
        expect(new Set(network.features.map(feature => feature.id)).size).toBe(network.features.length);
        expect(network.features.some(feature => feature.geometry.coordinates.length < 2)).toBe(false);
        const junction = point(200);
        const connected = network.features.filter(feature => feature.geometry.coordinates.some(p => p[0] === junction[0] && p[1] === junction[1]));
        expect(connected).toHaveLength(3);
        for (const feature of connected) expect([feature.geometry.coordinates[0], feature.geometry.coordinates.at(-1)]).toContainEqual(junction);
        const connector = network.features.find(feature => feature.geometry.coordinates.at(-1)?.[1] === point(200, 80)[1])!;
        expect(connector.properties?.roadLengthMeters).toBeCloseTo(80, 2);
    });

    it('places each sample at an on-road arc-length midpoint above ground rather than the off-road centroid', () => {
        const roads: FeatureCollection<LineString> = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
            geometry: { type: 'LineString', coordinates: [point(0), point(100), point(100, 100)] } }] };
        const views = roadViewpoints(roads);
        expect(views.features[0].geometry.type).toBe('Point');
        if (views.features[0].geometry.type !== 'Point') throw new Error('Expected a point.');
        const sample = toMeters(views.features[0].geometry.coordinates);
        expect(sample[0]).toBeCloseTo(584100, 2);
        expect(sample[1]).toBeCloseTo(4507000, 2);
        expect(sample[2]).toBe(1.5);
        expect(roads.features[0].geometry.type).toBe('LineString');
    });
});

it('measures roads in local meters and places the camera in workspace units', () => {
    const crs = '+proj=utm +zone=18 +datum=WGS84 +units=us-ft +no_defs';
    const project = createCoordinateTransform('EPSG:32618', crs);
    const points = [0, 250].map(x => project([584000 + x, 4507000]));
    const roads = segmentRoadNetwork({ type: 'FeatureCollection', features: [{
        type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points },
    }] }, crs);
    expect(roads.features).toHaveLength(2);
    const camera = roadViewpoints(roads, crs).features[0].geometry;
    if (camera.type !== 'Point') throw new Error('Expected a road camera.');
    expect(camera.coordinates[0] - points[0][0]).toBeCloseTo(62.5 * 3937 / 1200);
    expect(camera.coordinates[2]).toBeCloseTo(1.5 * 3937 / 1200);
});
