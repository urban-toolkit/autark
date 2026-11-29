import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';
import type { AutkDb } from '@urban-toolkit/autk-db';

const map = vi.hoisted(() => ({ init: vi.fn(), loadCollection: vi.fn(), updateRenderInfo: vi.fn(), updateColorMap: vi.fn(),
    updateThematic: vi.fn(), removeLayer: vi.fn(), draw: vi.fn(), fitBounds: vi.fn(), loadTiles: vi.fn(), getTileStats: vi.fn() }));
vi.mock('@urban-toolkit/autk-map', () => ({ AutkMap: class { constructor() { return map; } }, MapEvent: { CLICK: 'click' }, TILE_SOURCES: { osmLight: 'light' } }));

import { IMPACT_CONTEXT, UrbaneMap } from '../src/urbane/map';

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
