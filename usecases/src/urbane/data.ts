import type { FeatureCollection, Geometry } from 'geojson';

import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../shared/duckdb';
import { MANHATTAN_AREA, MANHATTAN_PBF } from './config';
import { csvFeatureIdentity } from './csv-indicators';
import type { CsvAggregation, CsvIndicator, CsvJoinReport } from './csv-indicators';

const URL = import.meta.env.BASE_URL;

export class UrbaneData {
    public db!: AutkDb;

    public async init(): Promise<void> {
        this.db = new AutkDb();
        await initializeUseCaseDb(this.db);
    }

    public async loadBaseData(datasets: string[]): Promise<void> {
        await this.db.loadOsm({
            pbfFileUrl: `${URL}data/${MANHATTAN_PBF}`,
            queryArea: MANHATTAN_AREA,
            outputTableName: 'table_osm',
            autoLoadLayers: {
                layers: ['surface', 'parks', 'water', 'roads', 'buildings'],
            },
        });

        await this.db.loadGeojson({
            geojsonFileUrl: `${URL}data/mnt_neighs.geojson`,
            outputTableName: 'neighborhoods',
        });

        await this.db.spatialQuery({
            tableRootName: 'table_osm_buildings',
            tableJoinName: 'neighborhoods',
        });

        for (const dataset of datasets) {
            await this.db.loadCsv({
                csvFileUrl: `${URL}data/${dataset}_manhattan_clean.csv`,
                outputTableName: dataset,
                geometryColumns: {
                    latColumnName: 'latitude',
                    longColumnName: 'longitude',
                },
            });

            await this.db.spatialQuery({
                tableRootName: 'neighborhoods',
                tableJoinName: dataset,
                groupBy: [{
                    column: 'key',
                    aggregateFn: 'count',
                    normalize: true,
                }],
            });
        }
    }

    public async joinNeighborhoodSkyExposure(): Promise<void> {
        await this.db.spatialQuery({
            tableRootName: 'neighborhoods',
            tableJoinName: 'table_osm_roads',
            groupBy: [{
                column: 'compute.skyViewFactor',
                aggregateFn: 'avg',
                normalize: true,
            }],
        });
    }

    public async loadActiveBuildings(
        datasets: string[],
        neighborhoodNames: string[],
        distance: number,
    ): Promise<FeatureCollection> {
        const inList = neighborhoodNames
            .map((name) => `'${name.replace(/'/g, "''")}'`)
            .join(', ') || 'NULL';

        await this.db.rawQuery({
            query: `
                SELECT geometry, properties, building_id, building_id AS id
                FROM   table_osm_buildings
                WHERE EXISTS (
                    SELECT 1
                    FROM json_each(properties->'sjoin'->'matches') AS neighborhood_match
                    WHERE neighborhood_match.value->'properties'->>'ntaname' IN (${inList})
                )
            `,
            output: { type: 'CREATE_TABLE', tableName: 'active_buildings', source: 'osm', tableType: 'buildings' },
        });

        for (const dataset of datasets) {
            await this.db.spatialQuery({
                tableRootName: 'active_buildings',
                tableJoinName: dataset,
                near: { distance, useCentroid: true },
                groupBy: [{
                    column: 'key',
                    aggregateFn: 'count',
                    normalize: true,
                }],
            });
        }

        await this.db.spatialQuery({
            tableRootName: 'active_buildings',
            tableJoinName: 'table_osm_roads',
            near: { distance: 300, useCentroid: true },
            groupBy: [{
                column: 'compute.skyViewFactor',
                aggregateFn: 'avg',
                normalize: true,
            }],
        });

        return this.getVectorLayer('active_buildings');
    }

    /** Spatially aggregate an uploaded point collection at both levels without mutating the source tables. */
    public async joinCsvIndicator(id: string, collection: FeatureCollection, aggregation: CsvAggregation, missingValues: number, distance: number) {
        if (!/^upload\d+$/.test(id)) throw new Error('Invalid upload ID.');
        const points = `urbane_csv_${id}`;
        const temporary: string[] = [];
        const values: CsvIndicator['values'] = { neighborhoods: new Map(), active_buildings: new Map() };
        const report: CsvJoinReport = { rows: collection.features.length, missingValues,
            neighborhoods: { matchedFeatures: 0, totalFeatures: 0 }, buildings: { matchedFeatures: 0, totalFeatures: 0 } };
        try {
            temporary.push(points);
            await this.db.loadGeojson({ geojsonObject: collection, outputTableName: points, sourceCrs: 'EPSG:4326', layerType: 'points' });
            for (const level of ['neighborhoods', 'active_buildings'] as const) {
                const root = `${points}_${level}`;
                temporary.push(root);
                await this.db.rawQuery({ query: `SELECT * FROM ${level === 'neighborhoods' ? 'neighborhoods' : 'table_osm_buildings'}`,
                    output: { type: 'CREATE_TABLE', tableName: root, source: 'osm', tableType: level === 'neighborhoods' ? 'polygons' : 'buildings' } });
                await this.db.spatialQuery({ tableRootName: root, tableJoinName: points,
                    ...(level === 'active_buildings' ? { near: { distance, useCentroid: true } } : {}),
                    groupBy: [{ column: '*', aggregateFn: 'count' },
                        ...(aggregation === 'count' ? [] : [{ column: 'value', aggregateFn: aggregation }])],
                });
                const joined = await this.db.getLayer(root);
                const coverage = level === 'neighborhoods' ? report.neighborhoods : report.buildings;
                coverage.totalFeatures = joined.features.length;
                for (const feature of joined.features) {
                    const count = Number(feature.properties?.sjoin?.count?.[points] ?? 0);
                    if (count > 0) coverage.matchedFeatures++;
                    const raw = aggregation === 'count' ? count : feature.properties?.sjoin?.[aggregation]?.[`${points}.value`];
                    values[level].set(csvFeatureIdentity(feature, level), typeof raw === 'number' && Number.isFinite(raw) ? raw : null);
                }
            }
            return { values, report };
        } finally {
            for (const name of temporary.reverse()) {
                try { await this.db.removeLayer(name); }
                catch (error) { console.warn(`Could not remove temporary CSV table ${name}.`, error); }
            }
        }
    }

    public async getLayer(name: string): Promise<FeatureCollection<Geometry | null>> {
        return this.db.getLayer(name);
    }

    public async getVectorLayer(name: string): Promise<FeatureCollection> {
        const layer = await this.db.getLayer(name);
        if (!isVectorFeatureCollection(layer)) throw new Error(`Expected vector layer ${name}.`);
        return layer;
    }

    public getLayersMetadata() {
        return this.db.getLayersMetadata();
    }

    public async updateLayer(name: string, data: FeatureCollection): Promise<void> {
        await this.db.updateTable({ tableName: name, data, strategy: 'replace' });
    }

    public async removeLayer(name: string): Promise<void> {
        await this.db.removeLayer(name);
    }
}
