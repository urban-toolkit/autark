import { describe, expect, it, vi } from 'vitest';
import { useDatabase } from '../../../fixtures/database';
import { serveLowerManhattan } from '../../../fixtures/lower-manhattan';

const client = useDatabase();

async function rows(query: string) {
  return await client.rawQuery({ query, output: { type: 'RETURN_OBJECT' } }) as Record<string, unknown>[];
}

describe('Lower Manhattan query areas', () => {
  it('imports the actual gallery PBF by bbox with all five layers', async () => {
    await client.setWorkspace('gallery_bbox');
    await serveLowerManhattan();
    const result = await client.loadOsm({ pbfFileUrl: '/data/lower_mnt.osm.pbf',
      queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
      autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] } });
    expect(result.layers).toHaveLength(5);
    expect(client.getLayersMetadata()).toHaveLength(5);
    expect((await client.getLayer('table_osm_surface')).features.length).toBeGreaterThan(0);
    expect((await client.getLayer('table_osm_buildings')).features.length).toBeGreaterThan(0);
    const mask = (await rows(`SELECT bool_and(ST_IsValid(geometry)) AS valid_geometry
      FROM ${client.getCurrentWorkspace()}.table_osm_surface`))[0];
    expect(mask.valid_geometry).toBe(true);
    for (const layer of ['roads', 'parks', 'water']) {
      const outside = (await rows(`SELECT COUNT(*) AS cnt
        FROM ${client.getCurrentWorkspace()}.table_osm_${layer},
          (SELECT ST_Union_Agg(geometry) AS mask FROM ${client.getCurrentWorkspace()}.table_osm_surface) surface
        WHERE properties['generated'] IS DISTINCT FROM 'coastline'
          AND NOT ST_IsEmpty(ST_Difference(geometry, surface.mask))`))[0];
      expect(Number(outside.cnt), `${layer} must be clipped to surface`).toBe(0);
    }
  }, 120_000);

  it('loads the real gallery named-area PBF with a warning when the New York region is incomplete', async () => {
    await client.setWorkspace('incomplete_region');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await serveLowerManhattan();
    await client.loadOsm({ pbfFileUrl: '/gallery.pbf',
      queryArea: { geocodeArea: 'New York', areas: ['Battery Park City', 'Financial District'] },
      autoLoadLayers: { layers: ['surface'] } });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/PBF geocodeArea "New York".*incomplete.*falling back/));
    expect((await client.getLayer('table_osm_surface')).features.length).toBeGreaterThan(0);
  }, 120_000);
});
