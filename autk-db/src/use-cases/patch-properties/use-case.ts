import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import { applyCollectionChanges, type PropertyEdit } from '@urban-toolkit/autk-core';
import { AUTK_ID_COLUMN } from '../../consts';
import { isVectorTable, type Table } from '../../interfaces';
import { qualifySqlTable, quoteSqlIdentifier } from '../../utils';

/** Read and write only identified JSON properties, leaving geometry and table metadata alone. */
export async function patchProperties(
  db: AsyncDuckDB, workspace: string, table: Table, edits: readonly PropertyEdit[],
): Promise<{ matched: number; changed: number }> {
  const has = (name: string, type: string) => table.columns.some(c => c.name === name && c.type === type);
  if (!isVectorTable(table) || !table.columns.some(c => c.type === 'GEOMETRY') || !has('properties', 'JSON')) {
    throw new TypeError('Property edits require a vector layer with a JSON properties column.');
  }
  if (!has(AUTK_ID_COLUMN, 'BIGINT')) throw new Error('Load the layer with getLayer before editing session IDs.');
  if (!Array.isArray(edits)) throw new TypeError('Expected an array of property edits.');
  if (!edits.length) return { matched: 0, changed: 0 };

  // Capture caller-owned values before yielding. An isolated connection keeps
  // unrelated reads and writes out of the transaction.
  const changes: readonly PropertyEdit[] = structuredClone(edits);
  const ids = new Set(changes.map(edit => {
    if (!Number.isSafeInteger(edit.id) || edit.id < 0) throw new TypeError('Invalid property edit target.');
    if (edit.path[0] === '__autk_layer') throw new TypeError('Cannot patch the internal layer marker.');
    if (table.type === 'buildings' && ['parts', 'building_id'].includes(edit.path[0])) {
      throw new TypeError('Changing building components or their association requires a full feature update.');
    }
    return edit.id;
  }));
  const target = qualifySqlTable(workspace, table.name);
  const id = quoteSqlIdentifier(AUTK_ID_COLUMN);
  const conn = await db.connect();
  try {
    await conn.query('BEGIN TRANSACTION');
    try {
      const rows = await conn.query(`SELECT ${id} AS sid, properties::VARCHAR AS props FROM ${target}
        WHERE ${id} IN (SELECT unnest('[${[...ids].join(',')}]'::BIGINT[]))`);
      // Core checks duplicate/missing IDs, overlapping paths, JSON values and no-ops.
      const features = rows.toArray().map(row => ({
        type: 'Feature' as const, autkId: Number(row.sid), geometry: null,
        properties: row.props === null ? null : JSON.parse(row.props),
      }));
      const { collection, summary } = applyCollectionChanges({ type: 'FeatureCollection', features }, changes);
      const changed = new Set<number>(summary.affectedIds);
      if (changed.size) {
        const staged = Object.create(null);
        collection.features.forEach((feature, i) => {
          const key = features[i].autkId;
          if (changed.has(key)) staged[key] = feature.properties;
        });
        const write = await conn.prepare(`UPDATE ${target} AS target SET properties = staged.value
          FROM json_each(?::JSON) AS staged WHERE target.${id} = staged.key::BIGINT
          RETURNING target.${id}`);
        try {
          const result = await write.query(JSON.stringify(staged));
          if (result.numRows !== changed.size) throw new Error('Property update did not match every changed feature.');
        } finally {
          await write.close();
        }
      }
      await conn.query('COMMIT');
      return { matched: ids.size, changed: changed.size };
    } catch (error) {
      await conn.query('ROLLBACK');
      throw error;
    }
  } finally {
    await conn.close();
  }
}
