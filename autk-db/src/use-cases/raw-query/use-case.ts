import { AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';

import { RawQueryParams, RawQueryOutput } from './interfaces';
import { Table } from '../../interfaces';
import { getColumnsFromDuckDbTableDescribe, quoteSqlIdentifier, toPlain } from '../../utils';
import { validateRawQuery } from './validate-query';

/**
 * Executes a raw SQL query with safety validation against mutation statements.
 */
export class RawQueryUseCase {
  private conn: AsyncDuckDBConnection;

  constructor(conn: AsyncDuckDBConnection) {
    this.conn = conn;
  }

  validate(params: RawQueryParams): string {
    const query = validateRawQuery(params.query);
    if (params.output.type === 'CREATE_TABLE') {
      quoteSqlIdentifier(params.output.tableName!);
    }
    return query;
  }

  async exec(params: RawQueryParams, workspace: string): Promise<Table | RawQueryOutput> {
    const query = this.validate(params);
    const schema = quoteSqlIdentifier(workspace);
    await this.conn.query(`USE ${schema}`);

    if (params.output.type === 'CREATE_TABLE') {
      const tableName = params.output.tableName!;
      const qualifiedTableName = `${schema}.${quoteSqlIdentifier(tableName)}`;
      await this.conn.query(`CREATE OR REPLACE TABLE ${qualifiedTableName} AS\n${query}\n`);
      const describeResult = await this.conn.query(`DESCRIBE ${qualifiedTableName}`);

      const table = {
        source: params.output.source || 'user',
        ...(params.output.tableType ? { type: params.output.tableType } : {}),
        name: tableName,
        columns: getColumnsFromDuckDbTableDescribe(describeResult.toArray()),
      } as Table;

      return table;
    }

    const res = await this.conn.query(query);
    return res.toArray().map((row) => toPlain(row.toJSON())) as RawQueryOutput;
  }

}
