import { OSM_ELEMENT_METADATA_COLUMN } from '../../consts';
import { quoteSqlLiteral } from '../../utils';

/** Selects original parts in deterministic order for the existing OSM clustering rule. */
export const SELECT_BUILDING_GEOMETRY_QUERY = (qualifiedTableName: string, hasOsmMetadata = false) => `
  SELECT id, CAST(properties AS JSON) AS properties_json, CAST(ST_AsGeoJSON(geometry) AS JSON) AS geometry_json, ST_IsValid(geometry) AS valid_geometry, ST_IsEmpty(geometry) AS empty_geometry,
    ${hasOsmMetadata ? `json_extract_string(${OSM_ELEMENT_METADATA_COLUMN}, '$[0].osm_type')` : "'way'"} AS osm_type,
    ${hasOsmMetadata ? `json_extract_string(${OSM_ELEMENT_METADATA_COLUMN}, '$[0].osm_id')` : 'CAST(id AS VARCHAR)'} AS osm_id
  FROM ${qualifiedTableName}
  ORDER BY id
`;

/**
 * Compare only named candidates for part-only relations. The union is temporary:
 * collection and provenance still use each original geometry.
 */
export const MATCH_BUILDING_OUTLINES_QUERY = (
  qualifiedTableName: string,
  candidates: Array<{ relationId: string; members: string[]; outlines: string[] }>,
) => `
  WITH matches AS (
    SELECT value->>'relationId' AS relation_id, value->'members' AS members, value->'outlines' AS outlines
    FROM json_each(${quoteSqlLiteral(JSON.stringify(candidates))}::JSON)
  ), footprints AS (
    SELECT m.relation_id, ST_Union_Agg(p.geometry) AS geometry
    FROM matches m CROSS JOIN LATERAL json_each(m.members) member
    JOIN ${qualifiedTableName} p ON CAST(p.id AS VARCHAR) = json_extract_string(member.value, '$')
    GROUP BY m.relation_id
  ), exact AS (
    SELECT m.relation_id, CAST(o.id AS VARCHAR) AS outline_id
    FROM matches m JOIN footprints f USING (relation_id)
    CROSS JOIN LATERAL json_each(m.outlines) candidate
    JOIN ${qualifiedTableName} o ON CAST(o.id AS VARCHAR) = json_extract_string(candidate.value, '$')
    WHERE ST_Equals(o.geometry, f.geometry)
  )
  SELECT relation_id, outline_id FROM exact
  QUALIFY count(*) OVER (PARTITION BY relation_id) = 1 AND count(*) OVER (PARTITION BY outline_id) = 1
`;

/** Tests orphan parts against original outline geometry, including holes, without repairing or unioning it. */
export const SELECT_ORPHAN_OUTLINE_OWNERS_QUERY = (
  qualifiedTableName: string,
  outlines: Array<{ id: string; relationId: string; mustCover?: string[] }>,
  orphanIds: string[],
) => `
  WITH candidates AS (
    SELECT value->>'id' id, value->>'relationId' relation_id, value->'mustCover' AS required_members
    FROM json_each('${JSON.stringify(outlines).replace(/'/g, "''")}'::JSON)
  ), outlines AS (
    SELECT id, relation_id FROM candidates
    WHERE id NOT IN (
      SELECT c.id FROM candidates c
      JOIN ${qualifiedTableName} footprint ON c.id = CAST(footprint.id AS VARCHAR)
      CROSS JOIN LATERAL json_each(c.required_members) m
      LEFT JOIN ${qualifiedTableName} part ON json_extract_string(m.value, '$') = CAST(part.id AS VARCHAR)
      WHERE part.id IS NULL OR NOT ST_Covers(footprint.geometry, part.geometry)
    )
  ), orphans AS (
    SELECT json_extract_string(value, '$') id
    FROM json_each('${JSON.stringify(orphanIds).replace(/'/g, "''")}'::JSON)
  )
  SELECT DISTINCT CAST(p.id AS VARCHAR) id, o.relation_id
  FROM ${qualifiedTableName} p
  JOIN orphans a ON a.id = CAST(p.id AS VARCHAR)
  CROSS JOIN outlines o
  JOIN ${qualifiedTableName} boundary ON o.id = CAST(boundary.id AS VARCHAR)
  WHERE ST_Covers(boundary.geometry, p.geometry)
  ORDER BY p.id, o.relation_id
`;

/**
 * Replaces part rows with one collection per building, without a geometric union.
 * The mapping file contains IDs and relation attributes, never coordinates.
 * Coordinates are collected directly from the source table exactly once.
 */
export const COLLECT_BUILDING_PARTS_QUERY = (qualifiedTableName: string, mappingFile: string, hasOsmMetadata = false) => `
  CREATE OR REPLACE TABLE ${qualifiedTableName} AS
  WITH indexed_parts AS (
    SELECT p.id, p.geometry, COALESCE(CAST(p.properties AS JSON), '{}'::JSON) AS properties,
      ${hasOsmMetadata ? `p.${OSM_ELEMENT_METADATA_COLUMN},` : ''}
      m.building_id, m.building_properties,
      ROW_NUMBER() OVER (PARTITION BY m.building_id ORDER BY p.id) - 1 AS geometry_index,
      COUNT(*) OVER (PARTITION BY m.building_id) AS part_count
    FROM ${qualifiedTableName} p
    JOIN read_json(${quoteSqlLiteral(mappingFile)}, columns = {id: 'BIGINT', building_id: 'BIGINT', building_properties: 'JSON'}) m ON p.id = m.id
  ), common_attributes AS (
    SELECT building_id, e.key, first(e.value) AS value
    FROM indexed_parts, LATERAL json_each(properties) e
    WHERE e.key NOT IN ('parts', 'building_id', 'geometryIndex', 'id')
    GROUP BY building_id, e.key
    HAVING COUNT(*) = MAX(part_count) AND COUNT(DISTINCT e.value) = 1
  ), common_properties AS (
    SELECT building_id, json_group_object(key, value) AS properties
    FROM common_attributes GROUP BY building_id
  )
  SELECT
    p.building_id AS id,
    p.building_id,
    ST_GeomFromGeoJSON(json_object('type', 'GeometryCollection',
      'geometries', to_json(list(CAST(ST_AsGeoJSON(geometry) AS JSON) ORDER BY geometry_index)))) AS geometry,
    json_merge_patch(COALESCE(c.properties, '{}'::JSON), first(p.building_properties),
      json_object('building_id', p.building_id, 'parts',
        to_json(list(json_merge_patch(p.properties,
          json_object('id', ${hasOsmMetadata ? `CAST(p.${OSM_ELEMENT_METADATA_COLUMN}->0->>'osm_id' AS BIGINT)` : 'p.id'}, 'geometryIndex', geometry_index)) ORDER BY geometry_index)))) AS properties
    ${hasOsmMetadata ? `, to_json(list(json_merge_patch(p.${OSM_ELEMENT_METADATA_COLUMN}->0,
      json_object('geometryIndex', geometry_index)) ORDER BY geometry_index)) AS ${OSM_ELEMENT_METADATA_COLUMN}` : ''}
  FROM indexed_parts p
  LEFT JOIN common_properties c ON p.building_id = c.building_id
  GROUP BY p.building_id, c.properties;
`;
