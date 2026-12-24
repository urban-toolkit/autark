import { expect, it, vi } from 'vitest';
import { calls, expectLocalFailure } from '../../../../fixtures/local-data';
import { NiteroiData } from '../../../../../src/niteroi/data';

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

it('does not fall back to Overpass when a local PBF load fails', () =>
    expectLocalFailure(() => new NiteroiData().load(vi.fn())));
