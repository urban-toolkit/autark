import { afterEach, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({
    init: vi.fn(), loadOsm: vi.fn(), loadGeoTiff: vi.fn(), loadCsv: vi.fn(),
    spatialQuery: vi.fn(), deriveLayer: vi.fn(), removeLayer: vi.fn(),
    getLayer: vi.fn().mockResolvedValue({ type: 'FeatureCollection', features: [] }),
}));
vi.mock('@urban-toolkit/autk-db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@urban-toolkit/autk-db')>()),
    AutkDb: class {
        init = calls.init;
        loadOsm = calls.loadOsm;
        loadGeoTiff = calls.loadGeoTiff;
        loadCsv = calls.loadCsv;
        spatialQuery = calls.spatialQuery;
        deriveLayer = calls.deriveLayer;
        removeLayer = calls.removeLayer;
        getLayer = calls.getLayer;
    },
}));
import { NiteroiData } from '../../../../src/niteroi/data';
import { ShadowsData } from '../../../../src/shadows/src/db';

afterEach(() => vi.clearAllMocks());

it('loads the local Niterói PBF before the unchanged raster/24-band join', async () => {
    await new NiteroiData().load(vi.fn());
    expect(calls.loadOsm).toHaveBeenCalledWith({
        pbfFileUrl: expect.stringMatching(/data\/niteroi\.osm\.pbf$/),
        queryArea: { geocodeArea: 'Rio de Janeiro', areas: ['Niterói'] },
        outputTableName: 'table_osm', autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads'] },
    });
    expect(calls.loadOsm.mock.invocationCallOrder[0]).toBeLessThan(calls.loadGeoTiff.mock.invocationCallOrder[0]);
    expect(calls.spatialQuery.mock.calls[0][0].near.distance).toBe(1000);
    expect(calls.spatialQuery.mock.calls[0][0].groupBy).toHaveLength(24);
    expect(calls.deriveLayer).toHaveBeenCalledWith(expect.objectContaining({ identity: 'preserve' }));
});

it('loads the local Manhattan PBF directly for Shadow Profiler', async () => {
    await new ShadowsData().load(vi.fn());
    expect(calls.loadOsm).toHaveBeenCalledWith({
        pbfFileUrl: expect.stringMatching(/data\/mnt-administrative-geocode-coastlines\.osm\.pbf$/),
        queryArea: { geocodeArea: 'New York', areas: ['Manhattan'] },
        outputTableName: 'table_osm', autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
    });
    expect(calls.loadCsv).not.toHaveBeenCalled();
    expect(calls.getLayer).toHaveBeenCalledWith('table_osm_buildings');
});

it.each([NiteroiData, ShadowsData])('does not fall back to Overpass when a local PBF load fails', async Data => {
    calls.loadOsm.mockRejectedValueOnce(new Error('Local PBF unavailable'));
    await expect(new Data().load(vi.fn())).rejects.toThrow('Local PBF unavailable');
    expect(calls.loadOsm).toHaveBeenCalledTimes(1);
    expect(calls.loadCsv).not.toHaveBeenCalled();
    expect(calls.loadGeoTiff).not.toHaveBeenCalled();
});
