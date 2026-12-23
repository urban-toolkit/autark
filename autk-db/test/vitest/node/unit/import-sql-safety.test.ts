import { describe, expect, it } from 'vitest';
import { LOAD_CSV_ON_TABLE_QUERY, LOAD_CSV_ON_TABLE_WITH_COORDINATES_QUERY, LOAD_CSV_ON_TABLE_WITH_WKT_QUERY } from '../../../../src/use-cases/load-csv/queries';
import { LOAD_JSON_ON_TABLE_QUERY, LOAD_JSON_ON_TABLE_WITH_COORDINATES_QUERY, LOAD_JSON_ON_TABLE_WITH_WKT_QUERY } from '../../../../src/use-cases/load-json/queries';

const input = { workspace: 'work"space', tableName: 'table;DROP TABLE x;--', sourceCrs: "crs'); DROP TABLE x;--", targetCrs: "target'crs", latColumnName: 'lat"name', longColumnName: 'long;DROP TABLE x;--', wktColumnName: 'shape"name' };
describe('CSV and JSON query construction', () => {
  it('quotes identifiers and SQL literals for plain imports', () => {
    expect(LOAD_CSV_ON_TABLE_QUERY("file'name.csv", input.tableName, "'", input.workspace)).toContain(`"work""space"."table;DROP TABLE x;--"`);
    expect(LOAD_CSV_ON_TABLE_QUERY("file'name.csv", input.tableName, "'", input.workspace)).toContain("'file''name.csv'");
    expect(LOAD_CSV_ON_TABLE_QUERY('file.csv', input.tableName, "'", input.workspace)).toContain("delim=''''");
    expect(LOAD_JSON_ON_TABLE_QUERY("file'name.json", input.tableName, input.workspace)).toContain("'file''name.json'");
  });
  it('quotes geometry columns and source/target CRS for spatial imports', () => {
    const queries = [
      LOAD_CSV_ON_TABLE_WITH_COORDINATES_QUERY({ ...input, csvFileUrl: 'f.csv', delimiter: ',' }),
      LOAD_JSON_ON_TABLE_WITH_COORDINATES_QUERY({ ...input, jsonFileUrl: 'f.json' }),
    ];
    for (const query of queries) {
      expect(query).toContain('CAST("long;DROP TABLE x;--" AS DOUBLE)');
      expect(query).toContain('CAST("lat""name" AS DOUBLE)');
      expect(query).toContain("'crs''); DROP TABLE x;--'");
      expect(query).toContain("'target''crs'");
    }
    for (const query of [LOAD_CSV_ON_TABLE_WITH_WKT_QUERY({ ...input, csvFileUrl: 'f.csv', delimiter: ',' }), LOAD_JSON_ON_TABLE_WITH_WKT_QUERY({ ...input, jsonFileUrl: 'f.json' })]) {
      expect(query).toContain('CAST("shape""name" AS VARCHAR)');
    }
  });
});
