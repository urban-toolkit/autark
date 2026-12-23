import { expect, it } from 'vitest';
import { isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { loadCity } from '../../../fixtures/city';
import { CHICAGO_AREA, CHICAGO_PBF } from '../../../../src/shadows/src/data';
import { prepareShadowScene } from '../../../../src/shadows/src/geometry';

it('loads Chicago offline and prepares a local metric shadow scene', async () => {
    const { db, water, warn } = await loadCity('shadows', CHICAGO_PBF, CHICAGO_AREA, ['surface', 'parks', 'water', 'roads', 'buildings']);
    // Lake Michigan is explicit natural=water, not a marine natural=coastline network.
    expect(water.features.every(feature => feature.properties?.generated !== 'coastline')).toBe(true);
    expect(warn.mock.calls.some(([message]) => /No coastline available/.test(String(message)))).toBe(true);
    const buildings = await db.getLayer('table_osm_buildings');
    if (!isVectorFeatureCollection(buildings)) throw new Error('Expected vector buildings.');
    expect(buildings.features.length).toBeGreaterThan(0);
    const scene = prepareShadowScene(buildings, db.getWorkspaceConfiguration().crs);
    expect(scene.triangles.length).toBeGreaterThan(0);
    expect(scene.origin[0]).toBeGreaterThan(400000);
    expect(scene.origin[1]).toBeGreaterThan(4600000);
    expect(scene.skippedBuildings).toBeLessThanOrEqual(buildings.features.length);
    expect(scene.triangles.every(triangle => triangle.sourceId.length > 0)).toBe(true);
}, 600_000);
