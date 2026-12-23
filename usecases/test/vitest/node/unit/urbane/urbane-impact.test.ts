import { describe, expect, it, vi } from 'vitest';
import type { Feature, FeatureCollection, Polygon } from 'geojson';

const render = vi.hoisted(() => vi.fn());
vi.mock('@urban-toolkit/autk-compute', () => ({ ComputeRender: class { run = render; }, ComputeGpgpu: class {} }));
import { impactClass, buildProposal, impactScene, compareVisibility, computeImpact, VIEW_DIRECTIONS, VIEW_HEIGHTS } from '../../../../../src/urbane/src/compute-impact';

function building(id: string, x: number): Feature<Polygon> {
    return { type: 'Feature', properties: { building_id: id, height: 30 }, geometry: {
        type: 'Polygon', coordinates: [[[x, 0], [x + 20, 0], [x + 20, 20], [x, 20], [x, 0]]],
    } };
}

const site = building('site', 100);
const target = building('target', 0);
const outsideNeighborhood = building('neighbor', 500);
const buildings: FeatureCollection = { type: 'FeatureCollection', features: [site, target, outsideNeighborhood] };

describe('Urbane proposal and impact scenes', () => {
    it('classifies unrounded changes once for the map, summary and results', () => {
        expect([-1.001, -1, 0, 1, 1.001].map(value => impactClass(value))).toEqual([
            'Loss', 'No measured change', 'No measured change', 'No measured change', 'Gain',
        ]);
        expect(impactClass(undefined)).toBe('Not analyzed');
        expect(impactClass(NaN)).toBe('Not analyzed');
        expect(impactClass(-10, true)).toBe('View target');
    });

    it('uses Core wall elevations when a negative min_level describes a basement', () => {
        const basement = { ...target, properties: { building_id: 'target', height: 34, min_level: -1 } };
        const scene = impactScene({ ...buildings, features: [site, basement] }, 'site', 'target', null);
        expect(scene.viewpoints.features[0].geometry.coordinates[2]).toBeCloseTo(3.4);
        expect(scene.viewpoints.features.at(-1)?.geometry.coordinates[2]).toBeCloseTo(32.3);
    });

    it('replaces all site geometry in the proposed scene and keeps neighbors outside the exploration selection', () => {
        const model = buildProposal(site, [{ height: 9, width: 100, depth: 100 }, { height: 38.4, width: 75, depth: 75 }]);
        const scene = impactScene(buildings, 'site', 'target', model);
        expect(model.geometry.type).toBe('GeometryCollection');
        expect(site.geometry.type).toBe('Polygon');
        expect(scene.existing.features).toEqual([site, outsideNeighborhood]);
        expect(scene.proposed.features).toEqual([model, outsideNeighborhood]);
        expect(scene.viewpoints.features.length).toBeGreaterThan(1);
    });

    it('reports every building in either scene, including the site and ones without a footprint', async () => {
        const flat: Feature<Polygon> = { ...building('flat', 200), properties: { building_id: 'flat' } };
        const sceneBuildings: FeatureCollection = { ...buildings, features: [...buildings.features, flat] };
        render.mockImplementation(async ({ viewpoints }: { viewpoints: { collection: FeatureCollection } }) => ({ ...viewpoints.collection,
            features: viewpoints.collection.features.map(feature => ({ ...feature, properties: { compute: { render: {
                objects: { 'buildings:neighbor': { layerId: 'buildings', autkId: 0, objectId: 'neighbor', visible: true, sampleRatio: 0.5 } } } } } })) }));
        render.mockClear();
        const changes = await computeImpact(sceneBuildings, 'site', 'target', buildProposal(site, [{ height: 72, width: 100, depth: 100 }]));
        expect(changes.map(change => change.id)).toEqual(['site', 'neighbor', 'flat']);
        expect(changes.find(change => change.id === 'neighbor')).toEqual({ id: 'neighbor', existing: 50, proposed: 50, delta: 0 });
        const request = render.mock.calls[0][0];
        expect(request.layers[0].objectIdProperty).toBe('building_id');
        expect(request.layers[0].collection.features[0]).toBe(site);
        expect(request.viewpoints.sampling).toEqual({ directions: VIEW_DIRECTIONS });
        expect(request.viewpoints.collection.features).toHaveLength(VIEW_HEIGHTS);
        const heights = request.viewpoints.collection.features.map((feature: Feature) => feature.geometry.type === 'Point' ? feature.geometry.coordinates[2] : 0);
        expect(new Set(heights).size).toBe(VIEW_HEIGHTS);
        expect(render).toHaveBeenCalledTimes(2);
    });

    it('rejects a target at the site or outside the supported analysis distance', () => {
        const model = buildProposal(site, [{ height: 72, width: 100, depth: 100 }]);
        expect(() => impactScene(buildings, 'site', 'site', model)).toThrow(/different building/i);
        expect(() => impactScene({...buildings,features:[site,building('outside',5000)]}, 'site', 'outside', model)).toThrow(/distance/i);
    });

    it('reuses concave ground geometry and holes, excludes elevated parts, and sets height by proposed use', () => {
        const footprint: Polygon = { type: 'Polygon', coordinates: [
            [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20], [0, 0]],
            [[2, 2], [2, 4], [4, 4], [4, 2], [2, 2]],
        ] };
        const annex = building('annex', 30).geometry;
        const overhang = building('overhang', -30).geometry;
        const source: Feature = { ...site, geometry: { type: 'GeometryCollection', geometries: [footprint, annex, overhang] }, properties: {
            ...site.properties, parts: [{ geometryIndex: 2, min_height: 10 }],
        } };
        const stacked = buildProposal(source, [{ height: 9, width: 100, depth: 100 }, { height: 38.4, width: 75, depth: 75 }]);
        const tall = buildProposal(source, [{ height: 72, width: 100, depth: 100 }]);
        const smallerBase = buildProposal(source, [{ height: 38.4, width: 60, depth: 50 }]);
        expect(stacked.geometry.geometries.slice(0, 2)).toEqual([footprint, annex]);
        expect(tall.geometry.geometries).toEqual([footprint, annex]);
        expect(stacked.properties?.parts).toEqual([
            { geometryIndex: 0, min_height: 0, height: 9 },
            { geometryIndex: 1, min_height: 0, height: 9 },
            { geometryIndex: 2, min_height: 9, height: expect.closeTo(47.4) },
        ]);
        expect(tall.properties?.parts[0].height).toBe(72);
        expect(smallerBase.properties?.parts[0].height).toBeCloseTo(38.4);
        expect(smallerBase.geometry.geometries[0].type).toBe('MultiPolygon');
        expect(source.geometry.geometries).toHaveLength(3);
    });

    it('stacks adjustable blocks without widening the supporting plate or filling a courtyard', () => {
        const outer = [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]];
        const hole = [[8, 8], [8, 12], [12, 12], [12, 8], [8, 8]];
        const source: Feature = { ...site, geometry: { type: 'Polygon', coordinates: [outer, hole] } };
        const model = buildProposal(source, [
            { height: 9, width: 100, depth: 100 },
            { height: 16, width: 75, depth: 60 },
            { height: 9, width: 70, depth: 45 },
        ]);
        expect(model.properties?.parts.map(({ min_height, height }: { min_height: number; height: number }) => [min_height, height]))
            .toEqual([[0, 9], [9, 25], [25, 34]]);
        expect(model.geometry.geometries[0]).toEqual(source.geometry);
        const plate = model.geometry.geometries[1];
        expect(plate.type).toBe('MultiPolygon');
        if (plate.type !== 'MultiPolygon') throw new Error('Expected a clipped plate');
        expect(plate.coordinates[0]).toHaveLength(2);
        expect(Math.min(...plate.coordinates[0][0].map(([x]) => x))).toBe(2.5);
        expect(Math.min(...plate.coordinates[0][0].map(([, y]) => y))).toBe(4);
        expect(() => buildProposal(source, [
            { height: 4, width: 100, depth: 100 },
            { height: 16, width: 70, depth: 70 },
            { height: 12, width: 90, depth: 70 },
        ])).toThrow(/wider/i);
    });

    it('does not generate a bounding-box replacement for an elevated-only building', () => {
        expect(() => buildProposal({ ...site, properties: { height: 30, min_height: 10 } })).toThrow(/ground geometry/i);
    });

    it('reports signed changes only for analyzed neighbors, including gains from zero', () => {
        const rows = compareVisibility(['lost', 'gained', 'unchanged'], new Map([['lost', 0.75]]), new Map([['gained', 0.25]]));
        expect(rows).toEqual([
            { id: 'lost', existing: 75, proposed: 0, delta: -75 },
            { id: 'gained', existing: 0, proposed: 25, delta: 25 },
            { id: 'unchanged', existing: 0, proposed: 0, delta: 0 },
        ]);
    });
});
