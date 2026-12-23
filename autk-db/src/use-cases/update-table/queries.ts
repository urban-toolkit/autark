import { AUTK_ID_COLUMN, AUTK_SOURCE_IDS_COLUMN } from '../../consts';
import { qualifySqlTable, quoteSqlIdentifier, quoteSqlLiteral } from '../../utils';
import { parseIdColumn } from './interfaces';

/** Replaces a layer using file data, never interpolating feature values as SQL. */
export const REPLACE_LAYER_TABLE_QUERY = (tempFileName: string, tableName: string, workspace: string, provenance = false) => `
  CREATE OR REPLACE TABLE ${qualifySqlTable(workspace, tableName)} AS
  SELECT row_number() OVER () AS id, feature->'id' AS geojson_id,
    CAST(feature->>'autkId' AS BIGINT) AS ${AUTK_ID_COLUMN},
    ${provenance ? `CAST(feature->'sourceAutkIds' AS BIGINT[]) AS ${AUTK_SOURCE_IDS_COLUMN},` : ''}
    ST_GeomFromGeoJSON(feature->>'geometry') AS geometry, feature->'properties' AS properties
  FROM (SELECT UNNEST(features) AS feature
    FROM read_json(${quoteSqlLiteral(tempFileName)}, columns = {type: 'VARCHAR', features: 'JSON[]'}));
  DESCRIBE ${qualifySqlTable(workspace, tableName)};
`;

/** Replaces a nonspatial table from a registered JSON file. */
export const REPLACE_DATA_TABLE_QUERY = (tempFileName: string, tableName: string, workspace: string) => `
  CREATE OR REPLACE TABLE ${qualifySqlTable(workspace, tableName)} AS
    SELECT * FROM read_json_auto(${quoteSqlLiteral(tempFileName)});
  DESCRIBE ${qualifySqlTable(workspace, tableName)};
`;

/** Creates a temporary layer staging table with an independently quoted name. */
export const CREATE_LAYER_STAGING_TABLE_QUERY = (tempFileName: string, stagingTableName: string) => `
  CREATE OR REPLACE TEMP TABLE ${quoteSqlIdentifier(stagingTableName)} AS
  SELECT TRY_CAST(feature->>'id' AS BIGINT) AS id, feature->'id' AS geojson_id,
    CAST(feature->>'autkId' AS BIGINT) AS ${AUTK_ID_COLUMN},
    ST_GeomFromGeoJSON(feature->>'geometry') AS geometry, feature->'properties' AS properties
  FROM (SELECT UNNEST(features) AS feature
    FROM read_json(${quoteSqlLiteral(tempFileName)}, columns = {type: 'VARCHAR', features: 'JSON[]'}));
`;

/** Creates a temporary nonspatial staging table. */
export const CREATE_DATA_STAGING_TABLE_QUERY = (tempFileName: string, stagingTableName: string) => `
  CREATE OR REPLACE TEMP TABLE ${quoteSqlIdentifier(stagingTableName)} AS
    SELECT * FROM read_json_auto(${quoteSqlLiteral(tempFileName)});
`;

/** Finds a supplied session ID that disagrees with the matched row. */
export const FIND_CONFLICTING_AUTK_ID_QUERY = (tableName: string, stagingTableName: string, idColumn: string, workspace: string) => {
  const { sqlExpression } = parseIdColumn(idColumn);
  return `SELECT staging.${AUTK_ID_COLUMN} AS supplied FROM ${qualifySqlTable(workspace, tableName)} AS target
    JOIN ${quoteSqlIdentifier(stagingTableName)} AS staging ON (target.${sqlExpression}) = (staging.${sqlExpression})
    WHERE staging.${AUTK_ID_COLUMN} IS NOT NULL AND staging.${AUTK_ID_COLUMN} <> target.${AUTK_ID_COLUMN}
    LIMIT 1;`;
};

/** Updates matching layer records. ID input is a column/path, not a SQL expression. */
export const UPDATE_LAYER_FROM_STAGING_QUERY = (tableName: string, stagingTableName: string, idColumn: string, workspace: string) => {
  const { sqlExpression } = parseIdColumn(idColumn);
  return `UPDATE ${qualifySqlTable(workspace, tableName)} AS target
    SET geometry = staging.geometry, properties = staging.properties
    FROM ${quoteSqlIdentifier(stagingTableName)} AS staging
    WHERE (target.${sqlExpression}) = (staging.${sqlExpression});`;
};

/** Deletes rows matching a column/path in staging; arbitrary expressions are not accepted. */
export const DELETE_MATCHING_IDS_QUERY = (tableName: string, stagingTableName: string, idColumn: string, workspace: string) => {
  const { sqlExpression } = parseIdColumn(idColumn);
  return `DELETE FROM ${qualifySqlTable(workspace, tableName)}
    WHERE (${sqlExpression}) IN (SELECT (${sqlExpression}) FROM ${quoteSqlIdentifier(stagingTableName)});`;
};

/** Inserts rows from an independently quoted staging table. */
export const INSERT_FROM_STAGING_QUERY = (tableName: string, stagingTableName: string, workspace: string) => `
  INSERT INTO ${qualifySqlTable(workspace, tableName)} SELECT * FROM ${quoteSqlIdentifier(stagingTableName)};
`;

/** Inserts new layer rows identified by a column/path. */
export const INSERT_LAYER_FROM_STAGING_QUERY = (tableName: string, stagingTableName: string, idColumn: string, workspace: string) => {
  const { sqlExpression } = parseIdColumn(idColumn);
  return `INSERT INTO ${qualifySqlTable(workspace, tableName)} (geometry, properties)
    SELECT staging.geometry, staging.properties FROM ${quoteSqlIdentifier(stagingTableName)} AS staging
    WHERE NOT EXISTS (SELECT 1 FROM ${qualifySqlTable(workspace, tableName)} AS target
      WHERE (target.${sqlExpression}) = (staging.${sqlExpression}));`;
};

/** Drops the staging table, including unusual or punctuation-containing names. */
export const DROP_STAGING_TABLE_QUERY = (stagingTableName: string) => `DROP TABLE IF EXISTS ${quoteSqlIdentifier(stagingTableName)};`;

/** Describes a table without treating dots in its name as qualification. */
export const DESCRIBE_TABLE_QUERY = (tableName: string, workspace: string) => `DESCRIBE ${qualifySqlTable(workspace, tableName)};`;
