import { computeBoundingBox } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../../shared/duckdb';
import { filterPillars, fillMissingBuildingHeights, MANHATTAN_AREA, MANHATTAN_PBF } from './data';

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

    /** Use the same footprint and height policy for the map and the shadow scene.
     * Bound the grid by the whole study area, including streets and open space. */
    public async studyArea(buildings: FeatureCollection) {
        const roads = await this.db.getLayer(ROADS_LAYER);
        if (!isVectorFeatureCollection(roads)) throw new Error('Expected vector roads.');
        const layers = this.db
            .getLayersMetadata()
            .filter((layer) =>
                ['table_osm_surface', 'table_osm_water', 'table_osm_parks', ROADS_LAYER, BUILDINGS_LAYER].includes(
                    layer.name,
                ),
            );
        const bounds = (
            await Promise.all(
                layers.map(async ({ name }) => {
                    const layer =
                        name === BUILDINGS_LAYER
                            ? buildings
                            : name === ROADS_LAYER
                              ? roads
                              : await this.db.getLayer(name);
                    return computeBoundingBox(layer as FeatureCollection);
                }),
            )
        ).filter((bound) => bound !== null);
        if (!bounds.length) throw new Error('The loaded area has no spatial bounds.');
        const areaBounds: [number, number, number, number] = [
            Math.min(...bounds.map((bound) => bound.minLon)),
            Math.min(...bounds.map((bound) => bound.minLat)),
            Math.max(...bounds.map((bound) => bound.maxLon)),
            Math.max(...bounds.map((bound) => bound.maxLat)),
        ];
        const footprints = filterPillars(buildings);
        const baselineBuildings = fillMissingBuildingHeights(footprints.collection).collection;
        return { roads, areaBounds, baselineBuildings };
    }
}
