import { hasSourceIds, resolveGeojsonIds } from '../../internal/geojson-ids';
import { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { GeojsonTable } from '../../interfaces';
import { LoadGeojsonParams } from './interfaces';
import { DEFAULT_WORKSPACE_NAME, DEFAULT_SOURCE_CRS, DEFAULT_WORKSPACE_CRS } from '../../consts';
import { FIND_INVALID_BUILDING_GEOMETRY_QUERY, LOAD_FEATURE_COLLECTION_QUERY, LOAD_LAYER_FROM_FEATURE_COLLECTION_QUERY } from './queries';
import { getColumnsFromDuckDbTableDescribe, qualifySqlTable } from '../../utils';
import type { FeatureCollection, Geometry } from 'geojson';
import type { BoundingBox } from '@urban-toolkit/autk-core';
import { assertVectorLayerType, ensureAutkIds, inferGeometryFamily, normalizeBuildingFeature, isBuildingCandidate } from '@urban-toolkit/autk-core';

/**
 * Loads a GeoJSON FeatureCollection as a spatial layer table.
 */
export class LoadGeojsonUseCase {
  /** DuckDB instance used for registering files and VFS operations. */
  private db: AsyncDuckDB;
  /** Active DuckDB connection used for executing queries. */
  private conn: AsyncDuckDBConnection;

  /**
   * @param db - DuckDB instance used for file registration.
   * @param conn - Active DuckDB connection for queries.
   */
  constructor(db: AsyncDuckDB, conn: AsyncDuckDBConnection) {
    this.db = db;
    this.conn = conn;
  }

  /**
   * Imports a GeoJSON FeatureCollection into DuckDB as a spatial layer.
   *
   * Supports loading from a URL or an in-memory object, optional CRS transformation,
   * and optional clipping by `boundingBox`.
   *
   * @param params - Load configuration including input source, output table name, and optional bounding box or layer type.
   * @returns Metadata describing the created GeoJSON table.
   * @throws Error when input is invalid, missing, or the HTTP fetch fails for a URL input.
   * @example
   * const useCase = new LoadGeojsonUseCase(db, conn);
   * const table = await useCase.exec({ geojsonFileUrl: '/tmp/fc.json', outputTableName: 'my_layer' });
   */
  async exec(params: LoadGeojsonParams & { workspaceCrs?: string }): Promise<GeojsonTable> {
    return (await this.prepare(params))();
  }

  /** Serialize the identified input before opening a transaction or yielding to a caller. */
  async prepare({
    geojsonFileUrl,
    geojsonObject,
    outputTableName,
    sourceCrs = DEFAULT_SOURCE_CRS,
    boundingBox,
    workspace = DEFAULT_WORKSPACE_NAME,
    layerType,
    workspaceCrs = DEFAULT_WORKSPACE_CRS,
  }: LoadGeojsonParams & { workspaceCrs?: string }): Promise<() => Promise<GeojsonTable>> {
    if (boundingBox) boundingBox = { ...boundingBox };
    if (!geojsonFileUrl && !geojsonObject) {
      throw new Error('Either geojsonFileUrl or geojsonObject must be provided');
    }
    if (geojsonFileUrl && geojsonObject) {
      throw new Error('Cannot provide both geojsonFileUrl and geojsonObject. Please provide only one.');
    }

    let geojson: FeatureCollection<Geometry | null>;

    if (geojsonFileUrl) {
      const response = await fetch(geojsonFileUrl);
      if (!response.ok) {
        throw new Error(`HTTP error! Error to load ${geojsonFileUrl}! Status: ${response.status}`);
      }
      geojson = await response.json();
    } else {
      geojson = geojsonObject!;
    }

    if (geojson.type !== 'FeatureCollection') {
      throw new Error(`Invalid GeoJSON type! Just accepting FeatureCollection for now!`);
    }

    if (!Array.isArray(geojson.features)) throw new Error('Expected a GeoJSON features array');
    if (layerType !== undefined) assertVectorLayerType(layerType, outputTableName);
    const family = inferGeometryFamily(geojson);
    const geometryType = layerType ?? (family === 'mixed' ? undefined : family);
    const provenance = hasSourceIds(geojson.features);
    ensureAutkIds(geojson);
    const ids = resolveGeojsonIds(geojson.features);
    const features = geojson.features.map((feature, index) => {
      const identified = { ...feature, id: ids[index] };
      return geometryType === 'buildings' && isBuildingCandidate(identified) ? normalizeBuildingFeature(identified) : identified;
    });
    geojson = { ...geojson, features };

    const serialized = JSON.stringify(geojson);
    return async () => {
      const response = await this.createTableFromFeatureCollection(
        serialized, outputTableName, sourceCrs, workspaceCrs, workspace, boundingBox, geometryType !== 'buildings', provenance,
      );
      return {
        source: 'geojson',
        type: geometryType,
        ...(layerType !== undefined && { explicitLayerType: true }),
        columns: getColumnsFromDuckDbTableDescribe(response.toArray()),
        name: outputTableName,
      };
    };
  }

  /**
   * Creates a DuckDB table from a GeoJSON FeatureCollection by writing a temporary
   * file to the DuckDB VFS, loading it as a feature collection, transforming, and
   * creating the final layer table.
   *
   * @param geojson - The FeatureCollection to import.
   * @param outputTableName - Name of the resulting table to create.
   * @param sourceCrs - CRS of the source features.
   * @param targetCrs - Target CRS for the workspace.
   * @param workspace - Workspace (schema) name.
   * @param boundingBox - Optional bounding box to intersect geometries.
   * @returns The DuckDB query result describing the created table.
   * @private
   */
  private async createTableFromFeatureCollection(
    geojson: string,
    outputTableName: string,
    sourceCrs: string,
    targetCrs: string,
    workspace: string,
    boundingBox?: BoundingBox,
    cropGeometry = true,
    provenance = false,
  ) {
    const fileName = `temp_geojson_${Date.now()}_${Math.random().toString(36).substr(2, 9)}.json`;

    await this.db.registerFileText(fileName, geojson);

    const stagingTable = `${outputTableName}_feature_collection_${Date.now()}`;
    try {
      if (!cropGeometry) {
        const invalid = (await this.conn.query(FIND_INVALID_BUILDING_GEOMETRY_QUERY(fileName))).toArray()[0];
        if (invalid) throw new Error(`Building ${invalid.id} has invalid geometry; original coordinates were not changed`);
      }
      await this.conn.query(LOAD_FEATURE_COLLECTION_QUERY(fileName, stagingTable, workspace));
      return await this.conn.query(LOAD_LAYER_FROM_FEATURE_COLLECTION_QUERY(
        stagingTable, outputTableName, sourceCrs, targetCrs, workspace, boundingBox, cropGeometry, provenance,
      ));
    } finally {
      try {
        await this.conn.query(`DROP TABLE IF EXISTS ${qualifySqlTable(workspace, stagingTable)}`);
      } finally {
        await this.db.dropFile(fileName);
      }
    }
  }
}
