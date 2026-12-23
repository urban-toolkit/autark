import { expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ init: vi.fn(), loadOsm: vi.fn(), getLayer: vi.fn() }));
vi.mock('@urban-toolkit/autk-db', () => ({ AutkDb: class { init = db.init; loadOsm = db.loadOsm; getLayer = db.getLayer; },
    isVectorFeatureCollection: (value: unknown) => !!value }));
import { ShadowsData } from '../../../../../src/shadows/src/db';
import { MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS } from '../../../../../src/shadows/src/data';
import { gridSunDirection } from '../../../../../src/shadows/src/grid';
import { solarPosition } from '../../../../../src/shadows/src/solar';

it('loads Manhattan OSM layers without loading or computing fixed-period shadow data', async () => {
    db.getLayer.mockResolvedValue({ type: 'FeatureCollection', features: [] });
    const data = new ShadowsData();
    await data.load(() => {});
    expect(db.loadOsm).toHaveBeenCalledOnce();
    expect(db.loadOsm.mock.calls[0][0]).toMatchObject({ queryArea: { geocodeArea: 'New York', areas: ['Manhattan'] },
        pbfFileUrl: expect.stringContaining('mnt-administrative-geocode-coastlines.osm.pbf') });
    expect(db.getLayer).toHaveBeenCalledWith('table_osm_buildings');
});

it('uses Manhattan solar position and UTM zone 18 for the profiling direction', () => {
    const timestamp = '2024-06-21T18:00:00Z';
    const direction = gridSunDirection(timestamp, MANHATTAN_CENTER, MANHATTAN_SHADOW_CRS);
    const sun = solarPosition(timestamp, MANHATTAN_CENTER[1], MANHATTAN_CENTER[0]);
    expect(direction[2]).toBeCloseTo(Math.sin(sun.elevationDegrees * Math.PI / 180), 10);
    expect(direction).not.toEqual(gridSunDirection(timestamp));
});
