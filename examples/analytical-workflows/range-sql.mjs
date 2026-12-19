import { filterSql } from '@urban-toolkit/autk-db';

// The application owns the projection and sorting. DB compiles the shared condition.
export function lotQuery(filter) {
  const where = filterSql(filter, { area: 'area', height: 'height' });
  return `WITH source AS (
    SELECT properties->>'lot' AS lot,
           CAST(properties->>'area' AS DOUBLE) AS area,
           CAST(properties->>'height' AS DOUBLE) AS height
    FROM lots
  ) SELECT lot FROM source WHERE ${where} ORDER BY lot`;
}
