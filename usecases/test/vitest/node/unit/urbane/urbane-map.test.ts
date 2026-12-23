import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import type { AutkDb } from '@urban-toolkit/autk-db';

const map = vi.hoisted(() => ({ init: vi.fn(), loadCollection: vi.fn(), updateRenderInfo: vi.fn(), updateColorMap: vi.fn(),
    getFeatureIds: () => [40],
    updateThematic: vi.fn(), removeLayer: vi.fn(), draw: vi.fn(), fitBounds: vi.fn(), setSelection: vi.fn(), loadTiles: vi.fn(), getTileStats: vi.fn() }));
vi.mock('@urban-toolkit/autk-map', () => ({ AutkMap: class { constructor() { return map; } }, MapEvent: { CLICK: 'click' }, TILE_SOURCES: { osmLight: 'light' } }));

import { IMPACT_CONTEXT, IMPACT_ROADS, UrbaneMap } from '../../../../../src/urbane/src/map';

const canvas = {} as HTMLCanvasElement;
const collection: FeatureCollection = { type: 'FeatureCollection', features: [] };
const layers = [
    { name: 'neighborhoods', type: 'polygons' }, { name: 'table_osm_roads', type: 'polylines' },
    { name: 'table_osm_buildings', type: 'buildings' },
] as ReturnType<AutkDb['getLayersMetadata']>;

beforeEach(() => vi.clearAllMocks());

describe('Urbane map modes', () => {
    it('does not load borough buildings in neighborhood mode or show neighborhood polygons in building mode', async () => {
        const view = new UrbaneMap(canvas);
        await view.init(layers, vi.fn(), collection, collection);
        expect(map.loadCollection.mock.calls.map(([id]) => id)).toEqual(['neighborhoods', 'table_osm_roads']);
        expect(map.updateRenderInfo).toHaveBeenCalledWith('neighborhoods', expect.objectContaining({ isSkip: false, isClick: true }));

        view.showBuildings(collection);
        expect(map.updateRenderInfo).toHaveBeenCalledWith('neighborhoods', { isSkip: true, isClick: false });
        expect(map.updateRenderInfo).toHaveBeenCalledWith('active_buildings', { isSkip: false, isClick: true });
        view.showNeighborhoods();
        expect(map.removeLayer).toHaveBeenCalledWith('active_buildings');
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('neighborhoods', { isSkip: false, isClick: true });
    });

    it('toggles neighborhoods independently of imagery and only picks polygons in City', async () => {
        const view = new UrbaneMap(canvas);
        await view.init(layers, vi.fn(), collection, collection);
        map.updateRenderInfo.mockClear();
        view.setNeighborhoods(false, 'neighborhoods');
        expect(map.updateRenderInfo.mock.calls).toEqual([['neighborhoods', { isSkip: true, isClick: false }]]);
        view.showBuildings(collection);
        view.setNeighborhoods(true, 'active_buildings');
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('neighborhoods', { isSkip: false, isClick: false });
        view.showNeighborhoods();
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('neighborhoods', { isSkip: false, isClick: true });
        view.showBuildings(collection);
        expect(map.updateRenderInfo.mock.calls.at(-2)).toEqual(['neighborhoods', { isSkip: false, isClick: false }]);
        view.setNeighborhoods(undefined, 'active_buildings');
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('neighborhoods', { isSkip: true, isClick: false });
        expect(map.loadTiles).not.toHaveBeenCalled();
    });

    it('hides roads initially and toggles them without replacing data', async () => {
        const view = new UrbaneMap(canvas);
        await view.init(layers, vi.fn(), collection, collection);
        expect(map.updateRenderInfo).toHaveBeenCalledWith('table_osm_roads', expect.objectContaining({ isSkip: true }));
        view.setRoads(true);
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('table_osm_roads', { isSkip: false });
        view.setRoads(false);
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('table_osm_roads', { isSkip: true });
    });

    it('uses a null-aware numeric palette for CSV data and clears stale colors when a subset has no values', () => {
        const view = new UrbaneMap(canvas);
        const data: FeatureCollection = { type: 'FeatureCollection', features: [null, 10].map(value => ({
            type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { csv: { upload1: value } },
        })) };
        view.updateThematic('neighborhoods', data, 'csv.upload1');
        expect(map.updateColorMap).toHaveBeenCalledWith('neighborhoods', expect.objectContaining({
            colorMap: expect.objectContaining({ type: 'sequential' }),
        }));
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('neighborhoods', { isColorMap: true });
        view.updateThematic('neighborhoods', { ...data, features: data.features.slice(0, 1) }, 'csv.upload1');
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('neighborhoods', { isColorMap: false });
    });

    it('loads light imagery only on request and restores the opaque local surface when hidden', () => {
        const view = new UrbaneMap(canvas);
        map.getTileStats.mockReturnValue({ visible: true });
        view.setBasemap(false);
        expect(map.loadTiles).not.toHaveBeenCalled();
        view.setBasemap(true);
        expect(map.loadTiles).toHaveBeenCalledWith('imagery', { source: 'light' });
        expect(map.updateRenderInfo).toHaveBeenCalledWith('table_osm_surface', { isSkip: true });
        view.setBasemap(false);
        expect(map.updateRenderInfo).toHaveBeenCalledWith('imagery', { isSkip: true });
        expect(map.updateRenderInfo).toHaveBeenCalledWith('table_osm_surface', { isSkip: false });
        view.setBasemap(true);
        expect(map.loadTiles).toHaveBeenCalledTimes(1);
    });

    it('keeps the vector map unchanged if the imagery layer cannot load', () => {
        const view = new UrbaneMap(canvas);
        map.getTileStats.mockReturnValue(null);
        expect(() => view.setBasemap(true)).toThrow(/vector map is still available/);
        expect(map.updateRenderInfo).not.toHaveBeenCalled();
    });

    it('uses one neutral building color, keeps separate road grays and restores the roads toggle', () => {
        const view = new UrbaneMap(canvas);
        view.beginImpact(collection);
        const roads: FeatureCollection = { type: 'FeatureCollection', features: ['0', '1', '2'].map(id => ({
            type: 'Feature', autkId: Number(id), properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [10, 10]] },
        })) };
        const changes = [-25, 25, 0].map((delta, i) => ({ id: String(i), existing: 50, proposed: 50 + delta, delta }));
        view.showSkyImpact(roads, changes.map(c => ({ ...c, id: Number(c.id) })), 'proposed', true);
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith(IMPACT_ROADS, expect.objectContaining({ isClick: true }));
        expect(map.updateRenderInfo).toHaveBeenCalledWith(IMPACT_CONTEXT, { isClick: false });
        expect(map.updateThematic).toHaveBeenLastCalledWith(IMPACT_ROADS, expect.objectContaining({ collection: {
            ...roads, features: roads.features.map((feature, i) => ({ ...feature, properties: { impact: ['Loss', 'Gain', 'No measured change'][i] } })),
        } }));
        const palettes = map.updateColorMap.mock.calls.filter(([id]) => [IMPACT_CONTEXT, IMPACT_ROADS].includes(id));
        const buildings = palettes[0][1].colorMap;
        const segments = palettes[1][1].colorMap;
        expect(buildings.domainSpec.params).toEqual(['Loss', 'Gain', 'Other buildings', 'View target']);
        expect(segments.domainSpec.params).toEqual(['Loss', 'Gain', 'No measured change', 'Not analyzed']);
        expect(buildings.colors.slice(0, 3)).toEqual(segments.colors.slice(0, 3));
        expect(segments.colors[2]).not.toBe(segments.colors[3]);
        expect(map.fitBounds).not.toHaveBeenCalled();
        view.setRoads(true);
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('table_osm_roads', { isSkip: true });
        view.endImpact();
        expect(map.removeLayer).toHaveBeenCalledWith(IMPACT_ROADS);
        expect(map.updateRenderInfo).toHaveBeenCalledWith('table_osm_roads', { isSkip: false });
        view.beginImpact(collection);
        view.setRoads(false);
        view.showSkyImpact(roads, changes.map(c => ({ ...c, id: Number(c.id) })), 'existing', true);
        expect(map.updateThematic.mock.calls.at(-1)?.[1].collection.features.every((feature: { properties: { impact: string } }) => feature.properties.impact === 'Not analyzed')).toBe(true);
        view.showSkyImpact(undefined, [], 'existing', false);
        expect(map.updateRenderInfo).toHaveBeenCalledWith('table_osm_roads', { isSkip: true });
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith(IMPACT_CONTEXT, { isClick: true });
    });

    it('applies a strict one-percentage-point threshold to both building and road map colors', () => {
        const deltas = [-1.01, -1, -0.9, 0, 0.9, 1, 1.01];
        const expected = ['Loss', ...Array(5).fill('No measured change'), 'Gain'];
        const buildings: FeatureCollection = { type: 'FeatureCollection', features: deltas.map((_, i) => ({
            type: 'Feature', autkId: i, properties: { building_id: String(i) },
            geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
        })) };
        const changes = deltas.map((delta, i) => ({ id: String(i), existing: 50, proposed: 50 + delta, delta }));
        const view = new UrbaneMap(canvas);
        view.beginImpact(buildings);
        view.showImpact(buildings.features[0], buildings.features[0], undefined, 'proposed', changes.filter(change => change.id !== '2'));
        expect(map.updateThematic.mock.calls.at(-1)?.[1].collection.features.map((feature: { properties: { impact: string } }) => feature.properties.impact)).toEqual([
            'Loss', ...Array(5).fill('Other buildings'), 'Gain',
        ]);
        view.showImpact(buildings.features[0], buildings.features[0], undefined, 'existing', changes);
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith(IMPACT_CONTEXT, { isColorMap: false });
        expect(map.updateThematic.mock.calls.at(-1)?.[1].collection.features.every(
            (feature: { properties: { impact: string } }) => feature.properties.impact === 'Other buildings',
        )).toBe(true);
        const roads: FeatureCollection = { ...buildings, features: buildings.features.map(feature => ({ ...feature,
            geometry: { type: 'LineString', coordinates: [[0, 0], [10, 10]] },
        })) };
        view.showSkyImpact(roads, changes.map(c => ({ ...c, id: Number(c.id) })), 'proposed', true);
        expect(map.updateThematic.mock.calls.at(-1)?.[1].collection.features.map((feature: { properties: { impact: string } }) => feature.properties.impact)).toEqual(expected);
        expect(changes.map(change => change.delta)).toEqual(deltas);
    });

    it('highlights impacted buildings and roads without reframing the camera', () => {
        const view = new UrbaneMap(canvas);
        view.beginImpact(collection);
        view.highlightImpact(40 as import('@urban-toolkit/autk-core').AutkId);
        expect(map.setSelection).toHaveBeenLastCalledWith(IMPACT_CONTEXT, [40]);
        view.highlightSkyImpact(41 as import('@urban-toolkit/autk-core').AutkId);
        expect(map.setSelection).toHaveBeenLastCalledWith(IMPACT_ROADS, [41]);
        const site = { type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: [0, 0] } };
        view.showImpact(site, null, undefined, 'existing', []);
        view.highlightImpactSite();
        expect(map.setSelection).toHaveBeenLastCalledWith('impact_site', [40]);
        expect(map.setSelection).toHaveBeenCalledWith(IMPACT_CONTEXT, []);
        expect(map.fitBounds).not.toHaveBeenCalled();
        expect(map.draw).toHaveBeenCalledTimes(4);

        view.showImpact(site, null, undefined, 'proposed', []);
        map.setSelection.mockClear();
        view.highlightImpactSite();
        expect(map.setSelection.mock.calls).toEqual([[IMPACT_CONTEXT, []]]);
    });

    it('uses a separate picking layer for impact context and restores building exploration on revert', () => {
        const view = new UrbaneMap(canvas);
        view.showBuildings(collection);
        map.fitBounds.mockClear();
        view.beginImpact(collection);
        expect(map.fitBounds).not.toHaveBeenCalled();
        expect(map.updateRenderInfo).toHaveBeenCalledWith('active_buildings', { isSkip: true, isClick: false });
        expect(map.loadCollection).toHaveBeenLastCalledWith(IMPACT_CONTEXT, { collection, type: 'buildings' });
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith(IMPACT_CONTEXT, expect.objectContaining({ isClick: true }));
        view.endImpact();
        expect(map.removeLayer).toHaveBeenCalledWith(IMPACT_CONTEXT);
        expect(map.updateRenderInfo).toHaveBeenLastCalledWith('active_buildings', { isSkip: false, isClick: true });
    });
});
