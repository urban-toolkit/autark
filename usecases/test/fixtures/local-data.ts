import { afterEach, expect, vi } from 'vitest';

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

export { calls };

afterEach(() => vi.clearAllMocks());

export async function expectLocalFailure(load: () => Promise<unknown>) {
    calls.loadOsm.mockRejectedValueOnce(new Error('Local PBF unavailable'));
    await expect(load()).rejects.toThrow('Local PBF unavailable');
    expect(calls.loadOsm).toHaveBeenCalledTimes(1);
    expect(calls.loadCsv).not.toHaveBeenCalled();
    expect(calls.loadGeoTiff).not.toHaveBeenCalled();
}
