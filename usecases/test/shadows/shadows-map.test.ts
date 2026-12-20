import type { FeatureCollection } from 'geojson';
import { expect, it, vi } from 'vitest';

const map = vi.hoisted(() => ({ removeLayer: vi.fn(), init: vi.fn(), loadCollection: vi.fn(), loadTiles: vi.fn(), getTileStats: vi.fn(() => null), updateRenderInfo: vi.fn(), fitBounds: vi.fn(), draw: vi.fn() }));
vi.mock('@urban-toolkit/autk-map', () => ({
    AutkMap: class {
        removeLayer = map.removeLayer;
        init = map.init;
        loadCollection = map.loadCollection;
        loadTiles = map.loadTiles;
        getTileStats = map.getTileStats;
        updateRenderInfo = map.updateRenderInfo;
        fitBounds = map.fitBounds;
        draw = map.draw;
    },
    MapEvent: { CLICK: 'click' },
    TILE_SOURCES: { osmLight: 'osmLight' },
}));
vi.mock('@urban-toolkit/autk-db', () => ({ AutkDb: class {} }));
import { ShadowsMap } from '../../src/shadows/src/map';
import { BUILDINGS_LAYER, ROADS_LAYER } from '../../src/shadows/src/db';

it('enables the existing missing-height flag only for building layers', async () => {
    const buildings: FeatureCollection = { type: 'FeatureCollection', features: [{
        type: 'Feature', id: 7, properties: { building: 'yes' },
        geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] },
    }] };
    const roads: FeatureCollection = { type: 'FeatureCollection', features: [] };
    const surface: FeatureCollection = { type: 'FeatureCollection', features: [] };
    const layers: Parameters<ShadowsMap['init']>[0] = [
        { name: BUILDINGS_LAYER, type: 'buildings', source: 'osm', columns: [] },
        { name: ROADS_LAYER, type: 'roads', source: 'osm', columns: [] },
        { name: 'table_osm_surface', type: 'surface', source: 'osm', columns: [] },
    ];
    const getLayer = vi.fn().mockResolvedValue(surface);
    await new ShadowsMap({} as HTMLCanvasElement).init(layers, getLayer, roads, buildings);
    expect(map.loadCollection).toHaveBeenCalledWith(BUILDINGS_LAYER, {
        collection: buildings, type: 'buildings', loadConfig: { buildingsZeroHeight: true },
    });
    for (const name of [ROADS_LAYER, 'table_osm_surface']) {
        expect(map.loadCollection.mock.calls.find(([id]) => id === name)?.[1].loadConfig).toBeUndefined();
    }
    expect(map.loadCollection).toHaveBeenCalledTimes(3);
    expect(getLayer).toHaveBeenCalledExactlyOnceWith('table_osm_surface');
    expect(buildings.features[0].properties).toEqual({ building: 'yes' });
    expect(map.fitBounds).toHaveBeenCalledOnce();
});


it.each(['Gross shadow (min)', 'Continuous shadow impact (min)'])('removes stale %s when the scene changes', layer => {
    const view = new ShadowsMap({} as HTMLCanvasElement);
    Object.assign(view, { activeRasterLayerId: layer });
    map.removeLayer.mockClear();
    const buildings: FeatureCollection = { type: 'FeatureCollection', features: [] };
    view.updateBuildingsGeometry(buildings);
    view.updateBuildingsGeometry(buildings);
    expect(map.removeLayer.mock.calls).toEqual([[layer], [BUILDINGS_LAYER], [BUILDINGS_LAYER]]);
});
