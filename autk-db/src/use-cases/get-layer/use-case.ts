import { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { FeatureCollection } from 'geojson';

import { GET_LAYER_AS_GEOJSON_QUERY, GET_LAYER_OSM_ELEMENTS_QUERY } from './queries';
import type { GetLayerOptions } from './interfaces';
import { Table } from '../../interfaces';
import type { LayerType } from '@urban-toolkit/autk-core';
import { DEFAULT_WORKSPACE_NAME, OSM_ELEMENT_METADATA_COLUMN } from '../../consts';
import { quoteSqlIdentifier } from '../../utils';

/**
 * Exports a layer table as a GeoJSON FeatureCollection.
 */
export class GetLayerUseCase {
  /** Active DuckDB connection used to query layer data. */
  private conn: AsyncDuckDBConnection;

  /**
   * Initializes the use case with a DuckDB connection.
   *
   * @param conn - Active async DuckDB connection for executing queries.
   */
  constructor(conn: AsyncDuckDBConnection) {
    this.conn = conn;
  }

  /**
   * Exports one feature per stored vector row, or raster metadata for raster layers.
   *
   * The returned FeatureCollection always includes `__autk_layer` at the root,
   * and any duplicated per-feature `properties.__autk_layer` values are removed.
   *
   * @param table - The layer table with its type and column metadata.
   * @param workspace - Workspace (schema) name; defaults to `autk`.
   * @param options - Optional OSM element granularity; falls back to ordinary export without preserved provenance.
   * @returns A GeoJSON FeatureCollection representing the layer data.
   * @throws If the DuckDB query fails or the response cannot be parsed as GeoJSON.
   */
  async exec(table: Table & { type: LayerType }, workspace: string = DEFAULT_WORKSPACE_NAME, options: GetLayerOptions = {}): Promise<FeatureCollection> {
    let osmElements = Boolean(options.osmElements && table.source === 'osm' && table.type !== 'surface' && table.type !== 'raster'
      && table.columns.some(column => column.name === OSM_ELEMENT_METADATA_COLUMN && column.type === 'JSON')
      && (table.type !== 'buildings' || table.columns.some(column => column.name === 'building_id')));
    if (osmElements) {
      const missing = await this.conn.query(`SELECT 1 FROM ${quoteSqlIdentifier(workspace)}.${quoteSqlIdentifier(table.name)}
        WHERE ${OSM_ELEMENT_METADATA_COLUMN} IS NULL LIMIT 1`);
      osmElements = missing.numRows === 0;
    }
    const query = osmElements ? GET_LAYER_OSM_ELEMENTS_QUERY(table, workspace) : GET_LAYER_AS_GEOJSON_QUERY(table, workspace);
    const response = await this.conn.query(query);

    const raw: string = response.toArray()[0]?.geojson ?? '{"type":"FeatureCollection","features":[]}';
    // Source tags are strings: do not rewrite a legitimate tag containing "NaN".
    const featureCollection = JSON.parse(osmElements ? raw : raw.replace(/\bNaN\b/g, 'null')) as FeatureCollection & { __autk_layer?: LayerType };

    featureCollection.__autk_layer = table.type;

    for (const feature of featureCollection.features) {
      if (!feature.properties || typeof feature.properties !== 'object' || !('__autk_layer' in feature.properties)) continue;
      delete (feature.properties as Record<string, unknown>).__autk_layer;
    }

    return featureCollection;
  }
}
