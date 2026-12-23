import type { Feature, FeatureCollection, Geometry } from 'geojson';

import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../../shared/duckdb';
import { computeBoundingBox, normalizeBuildingFeature } from '@urban-toolkit/autk-core';
import { buildingId } from './compute-impact';
import {
  MANHATTAN_AREA,
  MANHATTAN_PBF,
  ROAD_IMPACT_ID,
  ROAD_IMPACT_RADIUS_METERS,
  VIEW_RANGE_MAP_UNITS,
} from './config';
import {
  csvFeatureIdentity,
  roadViewpoints,
  roadTransform,
  type CsvAggregation,
  type CsvIndicator,
  type CsvJoinReport,
} from './data';

const URL = import.meta.env.BASE_URL;

const OSM_LAYERS = ['surface', 'parks', 'water', 'roads', 'buildings'] as const;

/** Progress reported while loading the local PBF, in order. */
export const OSM_LOAD_STEPS: ReadonlyArray<readonly [key: string, message: string]> = [
  ['downloading-osm-data', 'Downloading the Manhattan map…'],
  ['processing-osm-data', 'Reading streets and buildings…'],
  ['processing-boundaries', 'Finding the Manhattan boundary…'],
  ...OSM_LAYERS.map((layer) => [layer, `Building the ${layer} layer…`] as const),
  ['clipping-layers', 'Trimming layers to Manhattan…'],
];

export class UrbaneData {
  public db!: AutkDb;

  private roadSearch?: RoadSearch;

  public nearbyRoads(baseline: FeatureCollection, site: Feature) {
    if (this.roadSearch?.baseline !== baseline) this.roadSearch = new RoadSearch(this.db, baseline);
    return this.roadSearch.nearbyRoads(site);
  }

  /** The visibility scene uses overlapping bounding boxes, independent of neighborhood selection. */
  public async nearbyBuildings(
    buildings: FeatureCollection,
    siteId: string,
    targetId: string,
  ): Promise<FeatureCollection> {
    const target = buildings.features.find((feature) => buildingId(feature) === targetId);
    const bounds = target && computeBoundingBox(target.geometry);
    if (!bounds) throw new Error('The view target needs usable geometry.');

    // Query IDs only. Reuse the original objects and preserve their order for both GPU runs.
    const range = VIEW_RANGE_MAP_UNITS;
    const rows = await this.db.rawQuery({
      query: `SELECT building_id FROM table_osm_buildings
              WHERE ST_XMax(geometry) >= ${bounds.minLon - range}
                AND ST_XMin(geometry) <= ${bounds.maxLon + range}
                AND ST_YMax(geometry) >= ${bounds.minLat - range}
                AND ST_YMin(geometry) <= ${bounds.maxLat + range}`,
      output: { type: 'RETURN_OBJECT' },
    });
    if (!Array.isArray(rows)) throw new Error('Expected building IDs.');
    const ids = new Set(rows.map((row) => String(row.building_id)));
    // Keep the site for the camera distance check even if it falls outside the scene.
    ids.add(siteId);
    return { ...buildings, features: buildings.features.filter((feature) => ids.has(buildingId(feature) ?? '')) };
  }

  public async init(): Promise<void> {
    this.db = new AutkDb();
    await initializeUseCaseDb(this.db);
  }

  /** Reports OSM_LOAD_STEPS.length + 2 + datasets.length steps, each before its work starts. */
  public async loadBaseData(datasets: string[], onProgress: (message: string) => void = () => {}): Promise<void> {
    await this.db.loadOsm({
      onProgress: (phase, layer) => {
        const step = OSM_LOAD_STEPS.find(([key]) => key === (layer ?? phase));
        if (step) onProgress(step[1]);
      },
      pbfFileUrl: `${URL}data/${MANHATTAN_PBF}`,
      queryArea: MANHATTAN_AREA,
      outputTableName: 'table_osm',
      autoLoadLayers: {
        layers: [...OSM_LAYERS],
      },
    });

    onProgress('Loading neighborhoods…');
    await this.db.loadGeojson({
      geojsonFileUrl: `${URL}data/mnt_neighs.geojson`,
      outputTableName: 'neighborhoods',
    });

    onProgress('Matching buildings to neighborhoods…');
    await this.db.spatialQuery({
      tableRootName: 'table_osm_buildings',
      tableJoinName: 'neighborhoods',
    });

    for (const dataset of datasets) {
      onProgress(`Adding ${dataset.replace(/_/g, ' ')} data…`);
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
        groupBy: [
          {
            column: 'key',
            aggregateFn: 'count',
            normalize: true,
          },
        ],
      });
    }
  }

  public async joinNeighborhoodSkyExposure(): Promise<void> {
    await this.db.spatialQuery({
      tableRootName: 'neighborhoods',
      tableJoinName: 'table_osm_roads',
      groupBy: [
        {
          column: 'compute.skyViewFactor',
          aggregateFn: 'avg',
          normalize: true,
        },
      ],
    });
  }

  public async loadActiveBuildings(
    datasets: string[],
    neighborhoodNames: string[],
    distance: number,
  ): Promise<FeatureCollection> {
    // A boundary building can match several neighborhoods. EXISTS keeps it once.
    const inList = neighborhoodNames.map((name) => `'${name.replace(/'/g, "''")}'`).join(', ') || 'NULL';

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
        groupBy: [
          {
            column: 'key',
            aggregateFn: 'count',
            normalize: true,
          },
        ],
      });
    }

    await this.db.spatialQuery({
      tableRootName: 'active_buildings',
      tableJoinName: 'table_osm_roads',
      near: { distance, useCentroid: true },
      groupBy: [
        {
          column: 'compute.skyViewFactor',
          aggregateFn: 'avg',
          normalize: true,
        },
      ],
    });

    return this.getVectorLayer('active_buildings');
  }

  /** Spatially aggregate an uploaded point collection at both levels without mutating the source tables. */
  public async joinCsvIndicator(
    id: string,
    rows: (number | null)[][],
    aggregation: CsvAggregation,
    missingValues: number,
    distance: number,
  ) {
    if (!/^upload\d+$/.test(id)) throw new Error('Invalid upload ID.');
    const points = `urbane_csv_${id}`;
    const temporary: string[] = [];
    const values: CsvIndicator['values'] = { neighborhoods: new Map(), active_buildings: new Map() };
    const report: CsvJoinReport = {
      rows: rows.length,
      missingValues,
      neighborhoods: { matchedFeatures: 0, totalFeatures: 0 },
      buildings: { matchedFeatures: 0, totalFeatures: 0 },
    };
    try {
      temporary.push(points);
      await this.db.loadCsv({
        csvObject: [['latitude', 'longitude', 'key', 'value'], ...rows],
        outputTableName: points,
        geometryColumns: { latColumnName: 'latitude', longColumnName: 'longitude' },
      });
      // spatialQuery writes into its root table. Join against copies to keep the originals intact.
      for (const level of ['neighborhoods', 'active_buildings'] as const) {
        const root = `${points}_${level}`;
        temporary.push(root);
        await this.db.rawQuery({
          query: `SELECT * FROM ${level === 'neighborhoods' ? 'neighborhoods' : 'table_osm_buildings'}`,
          output: {
            type: 'CREATE_TABLE',
            tableName: root,
            source: 'osm',
            tableType: level === 'neighborhoods' ? 'polygons' : 'buildings',
          },
        });
        await this.db.spatialQuery({
          tableRootName: root,
          tableJoinName: points,
          ...(level === 'active_buildings' ? { near: { distance, useCentroid: true } } : {}),
          groupBy: [
            { column: '*', aggregateFn: 'count' },
            ...(aggregation === 'count' ? [] : [{ column: 'value', aggregateFn: aggregation }]),
          ],
        });
        const joined = await this.db.getLayer(root);
        const coverage = level === 'neighborhoods' ? report.neighborhoods : report.buildings;
        coverage.totalFeatures = joined.features.length;
        for (const feature of joined.features) {
          const count = Number(feature.properties?.sjoin?.count?.[points] ?? 0);
          if (count > 0) coverage.matchedFeatures++;
          const raw = aggregation === 'count' ? count : feature.properties?.sjoin?.[aggregation]?.[`${points}.value`];
          values[level].set(
            csvFeatureIdentity(feature, level),
            typeof raw === 'number' && Number.isFinite(raw) ? raw : null,
          );
        }
      }
      return { values, report };
    } finally {
      for (const name of temporary.reverse()) {
        try {
          await this.db.removeLayer(name);
        } catch (error) {
          console.warn(`Could not remove temporary CSV table ${name}.`, error);
        }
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

// Convert the site once. Manhattan's UTM zone gives us ground meters for the radius test.
function metricFootprint(site: Feature, crs: string) {
  const toMeters = roadTransform(crs);
  const polygons = normalizeBuildingFeature(site)
    .geometry.geometries.flatMap((geometry) => {
      if (geometry.type === 'Polygon') return [geometry.coordinates];
      if (geometry.type === 'MultiPolygon') return geometry.coordinates;
      if (geometry.type === 'LineString') return [[geometry.coordinates]];
      if (geometry.type === 'MultiLineString') return geometry.coordinates.map((ring) => [ring]);
      return [];
    })
    .map((polygon) => polygon.map((ring) => ring.map((point) => toMeters(point))));
  if (!polygons.length) throw new Error('The site needs a usable footprint for road sky exposure.');

  return polygons;
}

/** Keep whole road segments in baseline order. OSM way IDs can repeat across segments. */
function selectRoadRows(baseline: FeatureCollection, indices: number[]): FeatureCollection {
  const features = indices.map((index) => {
    const feature = baseline.features[index];
    if (!feature) throw new Error('Unknown road sample.');
    return { ...feature, properties: { ...feature.properties, [ROAD_IMPACT_ID]: String(index) } };
  });
  return { type: 'FeatureCollection', features };
}

/** One sample table per app. A visibility-only session never creates it. */
export class RoadSearch {
  private ready?: Promise<void>;
  constructor(
    private readonly db: AutkDb,
    readonly baseline: FeatureCollection,
  ) {}

  private async loadSamples() {
    // Store numeric columns so the map workspace cannot clip, snap or reproject UTM samples.
    const { crs } = this.db.getWorkspaceConfiguration();
    const toMeters = roadTransform(crs);
    const rows = roadViewpoints(this.baseline, crs).features.map(({ geometry }, index) => {
      if (geometry.type !== 'Point') throw new Error('Road sky exposure requires point samples.');
      const [x, y] = toMeters(geometry.coordinates);
      return [index, x, y];
    });
    await this.db.loadCsv({
      outputTableName: 'urbane_road_samples',
      csvObject: [['idx', 'easting', 'northing'], ...rows],
    });
  }

  async nearbyRoads(site: Feature): Promise<FeatureCollection> {
    if (!this.baseline.features.length) return { type: 'FeatureCollection', features: [] };
    // Each polygon keeps its holes. A sample can match several overlapping building parts.
    const polygons = metricFootprint(site, this.db.getWorkspaceConfiguration().crs).map((coordinates) => {
      const json = JSON.stringify({ type: 'Polygon', coordinates }).replace(/'/g, "''");
      return `(ST_GeomFromGeoJSON('${json}'))`;
    });
    this.ready ??= this.loadSamples().catch((error) => {
      this.ready = undefined;
      throw error;
    });
    await this.ready;
    // Retain the small tolerance for points projected exactly onto the 300 m boundary.
    const radius = Math.sqrt(ROAD_IMPACT_RADIUS_METERS ** 2 + 1e-5);
    const rows = await this.db.rawQuery({
      query: `SELECT DISTINCT idx FROM urbane_road_samples
              CROSS JOIN (VALUES ${polygons.join(',')}) AS parts(footprint)
              WHERE ST_DWithin(ST_Point(easting, northing), footprint, ${radius})
              ORDER BY idx`,
      output: { type: 'RETURN_OBJECT' },
    });
    if (!Array.isArray(rows)) throw new Error('Expected road sample indices.');
    return selectRoadRows(
      this.baseline,
      rows.map((row) => Number(row.idx)),
    );
  }
}
