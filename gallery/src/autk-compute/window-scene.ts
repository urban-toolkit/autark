import type { RenderLayer } from '@urban-toolkit/autk-compute';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { clip } from './view-score';

export const crs = 'EPSG:32618';

// Extend neutral ground to the camera's far plane. Cut out the two scored
// surfaces so equal-depth fragments never compete for the same pixel.
const groundSql = `ST_Difference(
    ST_Envelope(ST_Buffer(ST_Union_Agg(src.geometry), ${clip.far})),
    (SELECT ST_Union_Agg(geometry) FROM (
      SELECT geometry FROM table_osm_parks UNION ALL SELECT geometry FROM table_osm_water
    )))`;

export async function loadCity() {
    const db = new AutkDb();
    try {
        await db.init({ duckdbBundles });
        await db.setWorkspace('downtown', { crs, precisionGrid: 0.01 });
        await db.loadOsm({
            pbfFileUrl: `${import.meta.env.BASE_URL}data/lower_mnt.osm.pbf`,
            queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
            autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
        });
        await db.deriveLayer({
            sourceTableName: 'table_osm_surface', outputTableName: 'ground', identity: 'group',
            columns: { geometry: groundSql },
        });
        async function layer(name: string) {
            const collection = await db.getLayer(name);
            if (!isVectorFeatureCollection(collection)) throw new Error(`Expected a vector layer for ${name}.`);
            return collection;
        }
        return {
            surface: await layer('table_osm_surface'),
            parks: await layer('table_osm_parks'),
            water: await layer('table_osm_water'),
            roads: await layer('table_osm_roads'),
            buildings: await layer('table_osm_buildings'),
            ground: await layer('ground'),
        };
    } finally {
        await db.destroy();
    }
}

export type City = Awaited<ReturnType<typeof loadCity>>;

export function windowScene(city: City, target: City['buildings']['features'][number]) {
    const { buildings, parks, water, ground } = city;
    const building = { ...buildings, features: [target] };
    const neighbors = { ...buildings, features: buildings.features.filter(f => f.autkId !== target.autkId) };
    const scene: RenderLayer[] = [
        { id: 'parks', collection: parks, type: 'parks' },
        { id: 'water', collection: water, type: 'water' },
        { id: 'ground', collection: ground, type: 'surface' },
        { id: 'neighbors', collection: neighbors, type: 'buildings' },
    ];
    return { building, scene };
}
