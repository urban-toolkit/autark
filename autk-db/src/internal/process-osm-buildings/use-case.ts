import { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import type { Geometry } from 'geojson';
import { computeIntersectingClusterIds } from '@urban-toolkit/autk-core';
import { Column } from '../../interfaces';
import { DEFAULT_WORKSPACE_NAME, OSM_BUILDING_MEMBER_ROLES, OSM_ELEMENT_METADATA_COLUMN } from '../../consts';
import { getColumnsFromDuckDbTableDescribe, qualifySqlTable } from '../../utils';
import { ProcessOsmBuildingsParams } from './interfaces';
import { MATCH_BUILDING_OUTLINES_QUERY, SELECT_BUILDING_GEOMETRY_QUERY, SELECT_ORPHAN_OUTLINE_OWNERS_QUERY, COLLECT_BUILDING_PARTS_QUERY } from './queries';

/**
 * Collects original OSM building parts into one stored feature per building.
 * Explicit building relations own their member ways and multipolygons, including disconnected parts;
 * a member with a role other than outline or part is a part only when it is a building by its own tags.
 * Orphan building:part ways covered by one relation outline inherit its ownership.
 * Remaining unassociated ways retain intersection-based grouping; shapes are never unioned.
 * Building IDs are minimum internal part keys, normally the minimum source ID, not transient cluster indices.
 * Geometry relations colliding with ways use negative internal keys; provenance retains their actual OSM IDs.
 */
export class ProcessOsmBuildingsUseCase {
  constructor(
    private db: AsyncDuckDB,
    private conn: AsyncDuckDBConnection,
  ) {}

  /**
   * Builds GeometryCollections with indexed part attributes, replacing the table atomically.
   * Explicit location=underground parts/relations are omitted from this surface layer before clustering.
   * Logs and omits unusable geometry; a relation with any unusable member is omitted as a whole.
   * Invalid membership and conflicting ownership also omit the affected relations
   * rather than aborting the import or guessing identity.
   * @throws If IDs are duplicated or database/collection construction fails.
   */
  async exec(params: ProcessOsmBuildingsParams): Promise<Column[]> {
    const { tableName, workspace = DEFAULT_WORKSPACE_NAME } = params;
    const qualifiedTableName = qualifySqlTable(workspace, tableName);
    const inputColumns = getColumnsFromDuckDbTableDescribe((await this.conn.query(`DESCRIBE ${qualifiedTableName}`)).toArray());
    const hasOsmMetadata = inputColumns.some(column => column.name === OSM_ELEMENT_METADATA_COLUMN);
    const rows = (await this.conn.query(SELECT_BUILDING_GEOMETRY_QUERY(qualifiedTableName, hasOsmMetadata))).toArray();
    const typesById = new Map(rows.map(row => [String(row.id), row.osm_type]));
    // Multipolygon members resolve by OSM ID; their internal key is negated when it collides with a way ID.
    const relationKeys = new Map(rows.filter(row => row.osm_type === 'relation').map(row => [String(row.osm_id), String(row.id)]));
    if (new Set(rows.map(row => String(row.id))).size !== rows.length) {
      throw new Error('OSM building part IDs must be unique');
    }
    const items: Array<{ id: string; geometry: Geometry; properties: Record<string, unknown> }> = [];
    const undergroundPartIds = new Set<string>();
    for (const row of rows) {
      const properties = row.properties_json == null ? {} : JSON.parse(row.properties_json);
      if (properties.location === 'underground') {
        undergroundPartIds.add(String(row.id));
        console.warn(`[autk-db] Skipping OSM building part ${String(row.id)} in ${qualifiedTableName}: location=underground is excluded from the surface building layer.`);
        continue;
      }
      const geometry = row.geometry_json == null ? null : JSON.parse(row.geometry_json) as Geometry;
      const reason = geometry == null ? 'missing geometry' : !row.valid_geometry ? 'invalid geometry'
        : row.empty_geometry ? 'empty geometry'
          : geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon' ? 'non-polygonal geometry' : null;
      if (reason) {
        console.warn(`[autk-db] Skipping OSM building part ${String(row.id)} in ${qualifiedTableName}: ${reason}; coordinates were not repaired.`);
        continue;
      }
      items.push({ id: String(row.id), geometry: geometry!, properties });
    }

    const itemsById = new Map(items.map(item => [item.id, item]));
    // A key stands only for a row of the member's own type: way and relation IDs never satisfy each other.
    const isType = (member: { id: string; type?: string }) => typesById.get(member.id) === (member.type ?? 'way');
    // Parts by internal key. A member with another role (roof, column, ...) is a part only when the building
    // layer selects it by its own tags; anything else, such as a roof line or an untagged area, adds nothing.
    // Invalid membership keeps all members for omission, even when their last role would normally be ignored.
    const relations = (params.relations ?? []).map(relation => ({ relation, members: relation.members
      .map(member => ({ ...member, osmId: member.id,
        id: member.type === 'relation' ? relationKeys.get(member.id) ?? `relation/${member.id}` : member.id }))
      .filter(member => relation.skipReason !== undefined || OSM_BUILDING_MEMBER_ROLES.includes(member.role)
        || (isType(member) && itemsById.get(member.id)?.properties.__autk_layer === 'buildings')) }));
    const ownership = new Map<string, string>();
    const relationProperties = new Map<string, Record<string, unknown>>();
    const skippedRelations = new Set<string>();
    for (const { relation, members } of relations) {
      if (relationProperties.has(relation.id)) throw new Error(`Duplicate OSM building relation ${relation.id}`);
      const skipReason = relation.skipReason ?? (members.length === 0 ? 'no way members' : undefined);
      if (skipReason) {
        skippedRelations.add(relation.id);
        console.warn(`[autk-db] Skipping OSM building relation ${relation.id} in ${qualifiedTableName}: ${skipReason}; all direct member ways omitted to avoid a partial building.`);
      }
      if (relation.properties.location === 'underground') {
        skippedRelations.add(relation.id);
        console.warn(`[autk-db] Skipping OSM building relation ${relation.id} in ${qualifiedTableName}: location=underground is excluded from the surface building layer.`);
      }
      const unusableMembers = members.filter(member => (!itemsById.has(member.id) || !isType(member))
        && !(undergroundPartIds.has(member.id) && isType(member)));
      if (unusableMembers.length > 0) {
        skippedRelations.add(relation.id);
        const ways = unusableMembers.filter(member => !member.type).map(member => member.osmId);
        const multipolygons = unusableMembers.filter(member => member.type).map(member => member.osmId);
        const unusable = [ways.length ? `ways ${ways.join(', ')}` : '', multipolygons.length ? `relations ${multipolygons.join(', ')}` : ''];
        console.warn(`[autk-db] Skipping OSM building relation ${relation.id} in ${qualifiedTableName}: missing or unusable geometry for ${unusable.filter(Boolean).join(' and ')}; all member ways omitted to avoid a partial building.`);
      }
      for (const member of members) {
        if (typesById.has(member.id) && !isType(member)) continue; // A relation cannot satisfy an absent way with the same ID.
        const owner = ownership.get(member.id);
        if (owner && owner !== relation.id) {
          skippedRelations.add(owner);
          skippedRelations.add(relation.id);
          console.warn(`[autk-db] Skipping OSM building relations ${owner}, ${relation.id} in ${qualifiedTableName}: ${member.type ?? 'way'} ${member.osmId} has conflicting ownership; all member ways omitted.`);
        } else {
          ownership.set(member.id, relation.id);
        }
      }
      relationProperties.set(relation.id, {
        ...relation.properties,
        osmRelation: { id: relation.id, members: relation.members, properties: relation.properties },
      });
    }

    const retainedItems = items.filter(item => !skippedRelations.has(ownership.get(item.id)!));
    const outlines: Array<{ id: string; relationId: string; mustCover?: string[] }> = [];
    for (const { relation, members } of relations) {
      if (skippedRelations.has(relation.id)) continue;
      const candidates = members.filter(member => {
        const tags = itemsById.get(member.id)?.properties;
        return tags && isType(member) && (member.role === 'outline' ||
          ((member.role === '' || member.role === 'outer') && tags.building && tags.building !== 'no'));
      });
      for (const member of candidates) {
        const part = itemsById.get(member.id)!.properties['building:part'];
        if (member.role === 'outline' || !part || part === 'no') {
          outlines.push({ id: member.id, relationId: relation.id });
        } else if (candidates.length === 1 && members.length > 1) {
          // Some roleless relations tag the entire footprint as both building and
          // building:part. Require it to cover every other member before using it.
          const mustCover = members.filter(other => other.id !== member.id).map(other => other.id);
          if (mustCover.length) outlines.push({ id: member.id, relationId: relation.id, mustCover });
        }
      }
    }
    const orphanIds = retainedItems.filter(item => !ownership.has(item.id)
      && !!item.properties['building:part'] && item.properties['building:part'] !== 'no').map(item => item.id);
    if (outlines.length > 0 && orphanIds.length > 0) {
      const candidates = (await this.conn.query(SELECT_ORPHAN_OUTLINE_OWNERS_QUERY(qualifiedTableName, outlines, orphanIds))).toArray();
      const ownersByPart = new Map<string, Set<string>>();
      for (const candidate of candidates) {
        if (!ownersByPart.has(candidate.id)) ownersByPart.set(candidate.id, new Set());
        ownersByPart.get(candidate.id)!.add(candidate.relation_id);
      }
      const inferredByRelation = new Map<string, string[]>();
      for (const [id, owners] of ownersByPart) {
        if (owners.size !== 1) {
          console.warn(`[autk-db] OSM building part ${id} in ${qualifiedTableName} has ambiguous outline containment in relations ${[...owners].join(', ')}; ownership was not inferred.`);
          continue;
        }
        const owner = [...owners][0];
        ownership.set(id, owner);
        if (!inferredByRelation.has(owner)) inferredByRelation.set(owner, []);
        inferredByRelation.get(owner)!.push(id);
      }
      for (const [owner, ids] of inferredByRelation) {
        const properties = relationProperties.get(owner)!;
        properties.osmRelation = { ...(properties.osmRelation as Record<string, unknown>),
          inferredParts: ids.map(id => ({ id, method: 'outline-containment' })) };
      }
    }
    // A standalone OSM footprint can duplicate a relation made entirely of parts.
    // Match before intersection clustering so an adjacent building cannot absorb it.
    const byName = new Map<string, string[]>();
    for (const { id, properties: tags } of retainedItems) {
      const name = tags.name;
      if (ownership.has(id) || typeof name !== 'string' || !name.trim() || !tags.building || tags.building === 'no'
          || (tags['building:part'] && tags['building:part'] !== 'no')) continue;
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name)!.push(id);
    }
    const matches = [];
    for (const { relation, members } of relations) {
      const name = relation.properties.name;
      if (skippedRelations.has(relation.id) || typeof name !== 'string' || !byName.has(name) || !members.length) continue;
      if (!members.every(member => {
        const part = itemsById.get(member.id)?.properties['building:part'];
        return member.role === 'part' || (member.role === '' && part && part !== 'no');
      })) continue;
      matches.push({ relationId: relation.id, members: members.map(m => m.id), outlines: byName.get(name)! });
    }
    if (matches.length) {
      const rows = await this.conn.query(MATCH_BUILDING_OUTLINES_QUERY(qualifiedTableName, matches));
      for (const { outline_id: id, relation_id: owner } of rows.toArray()) {
        ownership.set(id, owner);
        const properties = relationProperties.get(owner)!;
        properties.osmRelation = { ...(properties.osmRelation as Record<string, unknown>),
          inferredOutline: { id, method: 'name-and-footprint' } };
      }
    }
    const clusters = computeIntersectingClusterIds(retainedItems.filter(item => !ownership.has(item.id)));
    // Selection is ordered by internal part key, so the first member is the stable minimum key.
    const buildingIds = new Map<string, string>();
    const mapping = retainedItems.map(item => {
      const owner = ownership.get(item.id);
      const group = owner ? `relation:${owner}` : `cluster:${clusters.get(item.id)!}`;
      if (!buildingIds.has(group)) buildingIds.set(group, item.id);
      return {
        id: item.id, building_id: buildingIds.get(group)!,
        building_properties: owner ? relationProperties.get(owner)! : {},
      };
    });
    const fileName = `building_parts_${Date.now()}_${Math.random().toString(36).slice(2)}.json`;
    await this.db.registerFileText(fileName, JSON.stringify(mapping));
    try {
      await this.conn.query('BEGIN TRANSACTION');
      try {
        await this.conn.query(COLLECT_BUILDING_PARTS_QUERY(qualifiedTableName, fileName, hasOsmMetadata));
        await this.conn.query('COMMIT');
      } catch (error) {
        await this.conn.query('ROLLBACK');
        throw error;
      }
    } finally {
      await this.db.dropFile(fileName);
    }
    return getColumnsFromDuckDbTableDescribe((await this.conn.query(`DESCRIBE ${qualifiedTableName}`)).toArray());
  }
}
