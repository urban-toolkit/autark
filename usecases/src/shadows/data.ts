import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../shared/duckdb';
import { MANHATTAN_AREA, MANHATTAN_PBF } from './config';

export const ROADS_LAYER = 'table_osm_roads';
export const BUILDINGS_LAYER = 'table_osm_buildings';

export class ShadowsData {
    public readonly db = new AutkDb();

    public async load(onProgress: (message: string, note?: string) => void) {
        onProgress('Initializing spatial database…');
        await initializeUseCaseDb(this.db);
        onProgress('Loading Manhattan data…', 'Buildings, roads, parks, and water.');
        await this.db.loadOsm({
            pbfFileUrl: `${import.meta.env.BASE_URL}data/${MANHATTAN_PBF}`,
            queryArea: MANHATTAN_AREA,
            outputTableName: 'table_osm',
            autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
        });
        const buildings = await this.db.getLayer(BUILDINGS_LAYER);
        if (!isVectorFeatureCollection(buildings)) throw new Error('Expected vector buildings.');
        return { buildings };
    }
}
