import { allocateFeatureId, ensureAutkIds, reserveAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { FeatureCollection, Geometry } from 'geojson';

import { GET_LAYER_AS_GEOJSON_QUERY, GET_LAYER_OSM_ELEMENTS_QUERY } from './queries';
import type { ExportableTable, LayerCollection, Table } from '../../interfaces';
import type { LayerType } from '@urban-toolkit/autk-core';
import { AUTK_ID_COLUMN, DEFAULT_WORKSPACE_NAME, OSM_ELEMENT_METADATA_COLUMN } from '../../consts';
import { quoteSqlIdentifier } from '../../utils';

/**
 * Exports a layer table as a GeoJSON FeatureCollection.
 */
export class GetLayerUseCase {
  /** Active DuckDB connection used to query layer data. */
  private conn: AsyncDuckDBConnection;
  private readonly initializing = new Map<string, Promise<void>>();
  private readonly elementIds = new WeakMap<Table, Map<string, AutkId>>();

  /** Allocates identities for vector tables created without a feature collection. */
  async ensureTableIds(table: Table, workspace: string): Promise<void> {
    if (table.type === 'raster' || !table.columns.some(column => column.type === 'GEOMETRY')
      || table.columns.some(column => column.name === AUTK_ID_COLUMN)) return;
    const qualified = `${quoteSqlIdentifier(workspace)}.${quoteSqlIdentifier(table.name)}`;
    let pending = this.initializing.get(qualified);
    if (!pending) {
      pending = this.initializeTableIds(qualified);
      this.initializing.set(qualified, pending);
    }
    try {
      await pending;
      if (!table.columns.some(column => column.name === AUTK_ID_COLUMN)) {
        table.columns.push({ name: AUTK_ID_COLUMN, type: 'BIGINT' });
      }
    } finally {
      if (this.initializing.get(qualified) === pending) this.initializing.delete(qualified);
    }
  }

  private async initializeTableIds(qualified: string): Promise<void> {
    await this.conn.query(`ALTER TABLE ${qualified} ADD COLUMN IF NOT EXISTS ${AUTK_ID_COLUMN} BIGINT`);
    const rows = await this.conn.query(`SELECT COUNT(*) AS row_count FROM ${qualified} WHERE ${AUTK_ID_COLUMN} IS NULL`);
    const count = Number(rows.toArray()[0].row_count);
    if (!count) return;
    const first = reserveAutkIds(count);
    // A user-defined rowid can shadow DuckDB's physical row identifier. Assign
    // one value per updated row without joining on any user data.
    const sequence = `autk_feature_ids_${first}`;
    await this.conn.query(`CREATE TEMP SEQUENCE ${sequence} MINVALUE -1 START 0 MAXVALUE ${count - 1}`);
    try {
      await this.conn.query(`UPDATE ${qualified} SET ${AUTK_ID_COLUMN} = ${first}::BIGINT + nextval('${sequence}')
        WHERE ${AUTK_ID_COLUMN} IS NULL`);
    } finally {
      await this.conn.query(`DROP SEQUENCE ${sequence}`);
    }
  }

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
   * @param options - DB-compiled condition and optional OSM export granularity.
   * @returns A GeoJSON FeatureCollection representing the layer data.
   * @throws If the DuckDB query fails or the response cannot be parsed as GeoJSON.
   */
  async exec(table: ExportableTable, workspace: string = DEFAULT_WORKSPACE_NAME, options: { osmElements?: boolean; condition?: string } = {}): Promise<LayerCollection> {
    let osmElements = Boolean(options.osmElements && table.source === 'osm' && table.type !== 'surface' && table.type !== 'raster'
      && table.columns.some(column => column.name === OSM_ELEMENT_METADATA_COLUMN && column.type === 'JSON')
      && (table.type !== 'buildings' || table.columns.some(column => column.name === 'building_id')));
    if (osmElements) {
      const missing = await this.conn.query(`SELECT 1 FROM ${quoteSqlIdentifier(workspace)}.${quoteSqlIdentifier(table.name)}
        WHERE ${OSM_ELEMENT_METADATA_COLUMN} IS NULL LIMIT 1`);
      osmElements = missing.numRows === 0;
    }
    const query = osmElements ? GET_LAYER_OSM_ELEMENTS_QUERY(table, workspace, options.condition)
      : GET_LAYER_AS_GEOJSON_QUERY(table, workspace, options.condition);
    const response = await this.conn.query(query);

    const raw: string = response.toArray()[0]?.geojson ?? '{"type":"FeatureCollection","features":[]}';
    // Source tags are strings: do not rewrite a legitimate tag containing "NaN".
    const featureCollection = JSON.parse(osmElements ? raw : raw.replace(/\bNaN\b/g, 'null')) as FeatureCollection<Geometry | null> & { __autk_layer?: LayerType };

    featureCollection.__autk_layer = table.type;
    if (osmElements) {
      const ids = this.elementIds.get(table) ?? new Map<string, AutkId>();
      this.elementIds.set(table, ids);
      const occurrences = new Map<string, number>();
      for (const feature of featureCollection.features) {
        const domain = JSON.stringify([feature.id, feature.properties?.building_id]);
        const occurrence = occurrences.get(domain) ?? 0;
        occurrences.set(domain, occurrence + 1);
        const key = JSON.stringify([domain, occurrence]);
        const autkId = ids.get(key) ?? allocateFeatureId();
        ids.set(key, autkId);
        Object.assign(feature, { autkId });
      }
    }

    for (const feature of featureCollection.features) {
      if ('sourceAutkIds' in feature && feature.sourceAutkIds === null) Reflect.deleteProperty(feature, 'sourceAutkIds');
      if (!feature.properties || typeof feature.properties !== 'object' || !('__autk_layer' in feature.properties)) continue;
      delete (feature.properties as Record<string, unknown>).__autk_layer;
    }

    if (table.type === 'raster') return featureCollection as FeatureCollection<null>;
    return ensureAutkIds(featureCollection);
  }
}
