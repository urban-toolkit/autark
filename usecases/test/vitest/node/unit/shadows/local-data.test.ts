import { expect, it, vi } from 'vitest';
import { calls, expectLocalFailure } from '../../../../fixtures/local-data';
import { ShadowsData } from '../../../../../src/shadows/src/db';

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

it('does not fall back to Overpass when a local PBF load fails', () =>
    expectLocalFailure(() => new ShadowsData().load(vi.fn())));
