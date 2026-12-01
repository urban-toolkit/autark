import type { BoundingBox, LayerType } from '@urban-toolkit/autk-core';
import { qualifySqlTable, quoteSqlLiteral, sqlEnvelope } from '../../utils';
import { DEFAULT_WORKSPACE_NAME, OSM_BUILDING_MEMBER_ROLES, OSM_ELEMENT_METADATA_COLUMN } from '../../consts';

type Params = {
  tableName: string;
  layer: LayerType;
  sourceCrs: string;
  targetCrs: string;
  outputTableName: string;
  boundingBox?: BoundingBox;
  workspace?: string;
};

const AREA_LAYERS: LayerType[] = ['buildings', 'parks', 'water'];

/**
 * Produces a SQL script that extracts a specific OSM thematic layer from the raw
 * OSM elements table and writes a typed output table.
 *
 * The returned SQL creates intermediate temp tables for the selected layer,
 * builds geometries by joining nodes and ways, and writes the final table.
 *
 * @param params - Parameters controlling input/output table names and CRS.
 * @returns A SQL string that creates the output layer table and describes it.
 * @example
 * const sql = LOAD_LAYER_QUERY({ tableName: 'osm_ways', layer: 'buildings', sourceCrs: 'EPSG:4326', targetCrs: 'EPSG:3857', outputTableName: 'osm_buildings', workspace: 'autk' });
 */
export const LOAD_LAYER_QUERY = ({ tableName, layer, sourceCrs, targetCrs, outputTableName, boundingBox, workspace = DEFAULT_WORKSPACE_NAME }: Params) => {
  if (!['parks', 'water', 'buildings', 'roads', 'surface'].includes(layer)) throw new Error('Unsupported OSM layer.');
  const query = getLayerQuery(layer);

  const qualifiedInputTableName = qualifySqlTable(workspace, tableName);
  const qualifiedOutputTableName = qualifySqlTable(workspace, outputTableName);

  let actualTableName = qualifiedInputTableName;
  if (layer === 'surface') {
    actualTableName = qualifySqlTable(workspace, `${tableName}_boundaries`);
  }

  return `
    ${query(actualTableName)}
    CREATE OR REPLACE TEMP TABLE ${layer}_with_nodes_refs AS
      SELECT id, UNNEST(refs) as ref, UNNEST(range(length(refs))) as ref_idx
        FROM ${actualTableName}
        SEMI JOIN ${layer} USING (id)
          WHERE kind = 'way';

    CREATE OR REPLACE TEMP TABLE ${layer}_required_nodes_with_geometries AS
      SELECT id, ST_POINT(lon, lat) geometry
        FROM ${actualTableName} nodes
        SEMI JOIN ${layer}_with_nodes_refs
        ON nodes.id = ${layer}_with_nodes_refs.ref
        WHERE kind = 'node';

    CREATE OR REPLACE TABLE ${qualifiedOutputTableName} AS
      SELECT
          ${layer}.id,
          ${layer}.tags properties,
          ${layer}.refs,
          ${buildGeometrySelect({ sourceCrs, targetCrs, boundingBox, layer })} geometry,
          json_array(json_object('osm_type', 'way', 'osm_id', ${layer}.id, 'geometryIndex', 0,
            'tags', COALESCE(CAST(${layer}.tags AS JSON), '{}'::JSON))) AS ${OSM_ELEMENT_METADATA_COLUMN}
      FROM ${layer}
      JOIN ${layer}_with_nodes_refs
      ON ${layer}.id = ${layer}_with_nodes_refs.id
      JOIN ${layer}_required_nodes_with_geometries nodes
      ON ${layer}_with_nodes_refs.ref = nodes.id
      GROUP BY 1, 2, 3
      ${buildHavingClause({ sourceCrs, targetCrs, boundingBox, layer })};

    DESCRIBE ${qualifiedOutputTableName};
  `;
};

/**
 * Builds a geometry expression for area-like layers (buildings, parks, water).
 *
 * @param sourceCrs - CRS of source coordinates.
 * @param targetCrs - Destination CRS for the output layer.
 * @param boundingBox - Optional bbox to clip the resulting geometry.
 * @returns A SQL fragment that computes polygon or linestring geometry.
 */
function buildAreaGeometryExpression(sourceCrs: string, targetCrs: string, boundingBox?: BoundingBox) {
  const sourceLiteral = quoteSqlLiteral(sourceCrs);
  const targetLiteral = quoteSqlLiteral(targetCrs);
  const baseGeometry = `
    CASE
      WHEN refs[1] = refs[array_length(refs)] AND array_length(refs) > 3 THEN
        ST_Transform(
          ST_MakePolygon(
            ST_MakeLine(
              list(nodes.geometry ORDER BY ref_idx ASC)
            )
          ),
          ${sourceLiteral},
          ${targetLiteral},
          always_xy := true
        )
      ELSE
        ST_Transform(
          ST_MakeLine(
            list(nodes.geometry ORDER BY ref_idx ASC)
          ),
          ${sourceLiteral},
          ${targetLiteral},
          always_xy := true
        )
    END`;

  if (!boundingBox) return baseGeometry;

  const clippingGeometry = sqlEnvelope(boundingBox);
  return `ST_Intersection(${baseGeometry}, ${clippingGeometry})`;
}

/**
 * Chooses the correct geometry SQL fragment based on whether the layer is an area-type.
 *
 * @param params - Object containing source/target CRS, optional boundingBox, and the layer type.
 * @returns A SQL fragment producing the geometry column for SELECT.
 */
function buildGeometrySelect({
  sourceCrs,
  targetCrs,
  boundingBox,
  layer,
}: {
  sourceCrs: string;
  targetCrs: string;
  boundingBox?: BoundingBox;
  layer: LayerType;
}) {
  return AREA_LAYERS.includes(layer)
    ? buildAreaGeometryExpression(sourceCrs, targetCrs, boundingBox)
    : `ST_Transform(
        ST_MakeLine(
          list(nodes.geometry ORDER BY ref_idx ASC)
        ),
        ${quoteSqlLiteral(sourceCrs)},
        ${quoteSqlLiteral(targetCrs)},
        always_xy := true
      )`;
}

/**
 * Optionally appends a HAVING clause to require intersection with the bbox for area layers.
 *
 * @param params - Object containing source/target CRS, optional boundingBox, and the layer type.
 * @returns A SQL `HAVING` clause or empty string.
 */
function buildHavingClause({
  sourceCrs,
  targetCrs,
  boundingBox,
  layer,
}: {
  sourceCrs: string;
  targetCrs: string;
  boundingBox?: BoundingBox;
  layer: LayerType;
}) {
  if (!boundingBox || !AREA_LAYERS.includes(layer)) return '';

  const geometry = buildAreaGeometryExpression(sourceCrs, targetCrs, boundingBox);
  const clippingGeometry = sqlEnvelope(boundingBox);
  return `HAVING ST_Intersects(${geometry}, ${clippingGeometry})`;
}

/**
 * Maps a layer name to the corresponding SQL fragment producer.
 * Returns an empty producer when no layer-specific selector applies.
 */
function getLayerQuery(layer: string): (t: string) => string {
  switch (layer) {
    case 'parks':
      return GET_PARKS;
    case 'water':
      return GET_WATER;
    case 'buildings':
      return GET_BUILDINGS;
    case 'roads':
      return GET_ROADS;
    case 'surface':
      return GET_SURFACE;
    default:
      return () => '';
  }
}

/**
 * SQL producer that selects park ways from a raw OSM table.
 */
const GET_PARKS = (tableName: string) => `
  CREATE OR REPLACE TEMP TABLE parks AS
    SELECT id, tags, refs FROM ${tableName}
      WHERE kind = 'way' AND map_extract(tags, '__autk_layer')[1] = 'parks';
`;

/**
 * SQL producer that selects water ways from a raw OSM table.
 */
const GET_WATER = (tableName: string) => `
  CREATE OR REPLACE TEMP TABLE water AS
    SELECT id, tags, refs FROM ${tableName}
      WHERE kind = 'way' AND map_extract(tags, '__autk_layer')[1] = 'water';
`;

/**
 * SQL producer that selects building ways from a raw OSM table.
 * Outline and part members of building relations join even untagged; members with other roles join only by their own tags.
 */
const GET_BUILDINGS = (tableName: string) => `
  CREATE OR REPLACE TEMP TABLE buildings AS
    WITH relation_members AS (
      SELECT UNNEST(refs) AS member_id, UNNEST(ref_types) AS member_type, UNNEST(ref_roles) AS member_role
      FROM ${tableName}
      WHERE kind = 'relation' AND map_extract(tags, 'type')[1] = 'building'
    )
    SELECT id, tags, refs FROM ${tableName} w
      WHERE kind = 'way' AND (
        map_extract(tags, '__autk_layer')[1] = 'buildings'
        OR EXISTS (SELECT 1 FROM relation_members m WHERE m.member_type = 'way' AND m.member_id = w.id
          AND COALESCE(m.member_role, '') IN (${OSM_BUILDING_MEMBER_ROLES.map(role => `'${role}'`).join(', ')}))
      );
`;

/**
 * SQL producer that selects road ways from a raw OSM table.
 */
const GET_ROADS = (tableName: string) => `
  CREATE OR REPLACE TEMP TABLE roads AS
    SELECT id, tags, refs FROM ${tableName}
      WHERE kind = 'way' AND map_extract(tags, '__autk_layer')[1] = 'roads' AND array_length(refs) > 1;
`;

/**
 * SQL producer that selects surface ways from a raw OSM table.
 */
const GET_SURFACE = (tableName: string) => `
  CREATE OR REPLACE TEMP TABLE surface AS
    SELECT id, tags, refs FROM ${tableName}
      WHERE kind IN ('way');
`;
