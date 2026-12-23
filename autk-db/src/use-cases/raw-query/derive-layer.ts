import { assertVectorLayerType, type VectorLayerType } from '@urban-toolkit/autk-core';
import { AUTK_ID_COLUMN, AUTK_SOURCE_IDS_COLUMN, OSM_ELEMENT_METADATA_COLUMN } from '../../consts';
import type { Table } from '../../interfaces';
import { qualifySqlTable, quoteSqlIdentifier } from '../../utils';
import type { RawQueryParams } from './interfaces';

/** Project a vector source (SQL alias src). Expressions and clauses are trusted SQL. */
export interface DeriveLayerParams {
  sourceTableName: string;
  outputTableName: string;
  /** Keep each source at most once, create one entity per row, or create one per group. */
  identity: 'preserve' | 'new' | 'group';
  /** Output column names and SQL expressions, including geometry. Defaults to the source columns. */
  columns?: Readonly<Record<string, string>>;
  /** SQL after FROM, e.g. JOIN, WHERE, GROUP BY, ORDER BY or LIMIT. */
  clauses?: string;
  /** Defaults to the vector role of the source. Required for sources without a role. */
  layerType?: VectorLayerType;
}

export function derivedQuery(params: DeriveLayerParams, source: Table, workspace: string): RawQueryParams {
  const { identity, columns, clauses = '', outputTableName } = params;
  const type = params.layerType ?? source.type;
  assertVectorLayerType(type, outputTableName);
  const id = 'src.' + AUTK_ID_COLUMN;
  const parents = AUTK_SOURCE_IDS_COLUMN;
  const hasParents = source.columns.some(c => c.name === parents);
  const projection: string[] = [];
  switch (identity) {
    case 'preserve':
      projection.push(id);
      if (hasParents) projection.push('src.' + parents);
      break;
    case 'new':
      projection.push(`[${id}] AS ${parents}`);
      break;
    case 'group':
      projection.push(`list(DISTINCT ${id} ORDER BY ${id}) AS ${parents}`);
      break;
    default:
      throw new TypeError('Specify how the derived layer handles feature identity.');
  }
  const reserved = [AUTK_ID_COLUMN, parents, OSM_ELEMENT_METADATA_COLUMN];
  if (columns) {
    if (!Object.prototype.hasOwnProperty.call(columns, 'geometry')) throw new TypeError('A derived layer requires geometry.');
    for (const [name, expression] of Object.entries(columns)) {
      if (reserved.includes(name.toLowerCase())) throw new Error('Reserved column in derived layer.');
      projection.push(`(${expression}) AS ${quoteSqlIdentifier(name)}`);
    }
  } else {
    for (const { name } of source.columns) {
      if (!reserved.includes(name)) projection.push('src.' + quoteSqlIdentifier(name));
    }
  }
  return {
    query: `SELECT ${projection.join(', ')} FROM ${qualifySqlTable(workspace, source.name)} AS src\n${clauses}`,
    output: { type: 'CREATE_TABLE', tableName: outputTableName, tableType: type },
  };
}
