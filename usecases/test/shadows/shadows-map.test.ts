import type { FeatureCollection } from 'geojson';
import { expect, it, vi } from 'vitest';

const map = vi.hoisted(() => ({
    removeLayer: vi.fn(), init: vi.fn(), loadCollection: vi.fn(), loadTiles: vi.fn(), getTileStats: vi.fn(() => null),
    updateRenderInfo: vi.fn(), fitBounds: vi.fn(), draw: vi.fn(), setSelection: vi.fn(), on: vi.fn(),
    updateRaster: vi.fn(), updateColorMap: vi.fn(), updateThematic: vi.fn(),
}));
vi.mock('@urban-toolkit/autk-map', () => ({
    AutkMap: class {
        constructor(_canvas: unknown, options: { pickOn: string }) {
            // The map only includes the individual hit in this configuration.
            expect(options.pickOn).toBe('both');
        }
        events = { on: map.on };
        getFeatureIndex = () => ({
            idsAt: (positions: number[]) => positions.map(i => i + 100),
            positionsOf: (ids: number[]) => ids.map(i => i - 100),
        });
        setSelection = map.setSelection;
        updateRaster = map.updateRaster;
        updateColorMap = map.updateColorMap;
        updateThematic = map.updateThematic;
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

it('picks the pointer target independently of existing proposals and keeps both highlighted after picking', () => {
    const view = new ShadowsMap({} as HTMLCanvasElement);
    const picked = vi.fn();
    view.onBuildingSelection(picked);
    view.setBuildingPicking(true);
    const click = map.on.mock.calls.at(-1)![1];
    click({ layerId: BUILDINGS_LAYER, hit: 101, selection: [100, 101] });
    expect(picked).toHaveBeenLastCalledWith(1);
    const buildings: FeatureCollection = {
        type: 'FeatureCollection',
        features: ['new', 'picked', 'other'].map(building_id => ({
            type: 'Feature', properties: { building_id }, geometry: null,
        })),
    };
    view.highlightBuildingSources(buildings, new Set(['picked', 'new']));
    map.setSelection.mockClear();
    view.setBuildingPicking(false);
    expect(map.setSelection).toHaveBeenCalledWith(BUILDINGS_LAYER, [100, 101]);
    view.setBuildingPicking(true);
    click({ layerId: BUILDINGS_LAYER, hit: 100, selection: [101] });
    expect(picked).toHaveBeenLastCalledWith(0);
});

it('leaves building colors and selection alone when changing the comparison scale', () => {
    const view = new ShadowsMap({} as HTMLCanvasElement);
    const empty: FeatureCollection<null> = { type: 'FeatureCollection', features: [] };
    view.showBuildingAttribution(empty, new Map(), 5);
    map.updateRenderInfo.mockClear();
    map.setSelection.mockClear();
    map.updateColorMap.mockClear();
    view.showScenarioDiff(empty, 90, 15);
    view.showScenarioDiff(empty, 60, 15);
    expect(map.updateRenderInfo.mock.calls.some(([id]) => id === BUILDINGS_LAYER)).toBe(false);
    expect(map.updateColorMap.mock.calls.some(([id]) => id === BUILDINGS_LAYER)).toBe(false);
    expect(map.setSelection).not.toHaveBeenCalled();
    expect(map.updateRaster).toHaveBeenCalledTimes(2);
});
