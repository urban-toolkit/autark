import { describe, expect, it } from 'vitest';
import { isVectorFeatureCollection } from '../../../../src';
import { useDatabase } from '../../../fixtures/database';

const db = useDatabase();
const high = 2 ** 40 + 5;

function sites() {
  return {
    type: 'FeatureCollection' as const,
    features: [0, high, 17].map((autkId, i) => ({
      type: 'Feature' as const, autkId, id: 'site-' + i,
      properties: { label: ['A', 'B', 'C'][i] },
      geometry: { type: 'Point' as const, coordinates: [i * 10, 100] },
    })),
  };
}

async function read(name: string) {
  const result = await db.getLayer(name);
  if (!isVectorFeatureCollection(result)) throw new Error('Expected vectors');
  return result.features;
}

describe('derived vector identity', () => {
  it('captures source IDs, geometry and nested attributes before loading and replacing', async () => {
    await db.setWorkspace('snapshot');
    const source = sites();
    Reflect.deleteProperty(source.features[2], 'autkId');
    const loading = db.loadGeojson({ geojsonObject: source, sourceCrs: 'EPSG:3395', outputTableName: 'sites' });
    const assigned = source.features[2].autkId;
    expect(assigned).toBeGreaterThan(high);
    source.features[0].properties.label = 'modified';
    source.features[0].geometry.coordinates[0] = 42;
    source.features.reverse();
    await loading;
    const first = await read('sites');
    expect(first.map(f => f.autkId)).toEqual([0, high, assigned]);
    expect(first[0]).toMatchObject({ properties: { label: 'A' }, geometry: { coordinates: [0, 100] } });
    const replacement = sites();
    const updating = db.updateTable({ tableName: 'sites', strategy: 'replace', data: replacement });
    replacement.features[0].properties.label = 'late';
    replacement.features.length = 0;
    await updating;
    expect(await read('sites')).toMatchObject([{ autkId: 0, properties: { label: 'A' } }, { autkId: high }, { autkId: 17 }]);
  });

  it('preserves projected, filtered and reordered entities and rolls back an ambiguous join', async () => {
    await db.setWorkspace('preserve');
    await db.loadGeojson({ geojsonObject: sites(), sourceCrs: 'EPSG:3395', outputTableName: 'sites' });
    const base = { sourceTableName: 'sites', outputTableName: 'subset', identity: 'preserve' } as const;
    await db.deriveLayer({
      ...base, columns: { geometry: 'src.geometry', properties: 'src.properties' },
      clauses: "WHERE properties->>'label' <> 'C' ORDER BY ST_X(geometry) DESC",
    });
    const subset = await read('subset');
    expect(subset.map(f => [f.properties?.label, f.autkId])).toEqual([['B', high], ['A', 0]]);
    await expect(db.deriveLayer({ ...base, clauses: 'CROSS JOIN range(2)' })).rejects.toThrow(/duplicate/);
    expect(await read('subset')).toEqual(subset);
    await expect(db.deriveLayer({ ...base, clauses: '; SELECT 1' })).rejects.toThrow(/SELECT queries/);
    await expect(db.deriveLayer({ ...base, identity: undefined as never })).rejects.toThrow(/identity/);
  });

  it('allocates stable new IDs for splits and retains the distinct source IDs of groups', async () => {
    await db.setWorkspace('derive');
    await db.loadGeojson({ geojsonObject: sites(), sourceCrs: 'EPSG:3395', outputTableName: 'sites' });
    await db.deriveLayer({
      sourceTableName: 'sites', outputTableName: 'twins', identity: 'new',
      columns: { geometry: 'ST_Point(ST_X(geometry) + delta, ST_Y(geometry))', properties: 'properties' },
      clauses: 'CROSS JOIN range(2) AS offsets(delta)',
    });
    const twins = await read('twins');
    expect(new Set(twins.map(f => f.autkId)).size).toBe(6);
    expect(twins.every(f => f.autkId > high)).toBe(true);
    for (const f of twins) {
      const source = sites().features.find(s => s.properties.label === f.properties?.label)!;
      expect(f.sourceAutkIds).toEqual([source.autkId]);
    }
    expect(await read('twins')).toEqual(twins);
    await db.deriveLayer({
      sourceTableName: 'sites', outputTableName: 'centers', identity: 'group',
      columns: { geometry: 'ST_Point(avg(ST_X(geometry)), avg(ST_Y(geometry)))' },
      clauses: 'CROSS JOIN range(2)',
    });
    const [center] = await read('centers');
    expect(center).toMatchObject({ sourceAutkIds: [0, 17, high], geometry: { coordinates: [10, 100] } });
    expect(center.autkId).toBeGreaterThan(high);
    expect(center.properties).toEqual({});
    await db.deriveLayer({ sourceTableName: 'centers', outputTableName: 'copy', identity: 'preserve' });
    expect(await read('copy')).toEqual([center]);

    const exported = await db.getLayer('centers');
    if (!isVectorFeatureCollection(exported)) throw new Error('Expected centers');
    await db.updateTable({ tableName: 'centers', strategy: 'replace', data: exported });
    expect((await read('centers'))[0]).toMatchObject({ autkId: center.autkId, sourceAutkIds: [0, 17, high] });
    await db.loadGeojson({ geojsonObject: exported, sourceCrs: 'EPSG:3395', outputTableName: 'reloaded' });
    expect((await read('reloaded'))[0]).toMatchObject({ autkId: center.autkId, sourceAutkIds: [0, 17, high] });
  });

  it('preserves optional provenance and rejects invalid contributors before assigning IDs', async () => {
    await db.setWorkspace('contributors');
    const input = sites();
    Object.assign(input.features[0], { sourceAutkIds: [0, high] });
    const load = () => db.loadGeojson({ geojsonObject: input, sourceCrs: 'EPSG:3395', outputTableName: 'sites' });
    await load();
    const rows = await read('sites');
    expect(rows[0].sourceAutkIds).toEqual([0, high]);
    expect(rows[1]).not.toHaveProperty('sourceAutkIds');
    Reflect.deleteProperty(input.features[1], 'autkId');
    for (const sourceAutkIds of [[1, 1], [-1], [null], [1.5], ['1'], [Number.MAX_SAFE_INTEGER + 1], 12]) {
      Object.assign(input.features[0], { sourceAutkIds });
      await expect(load()).rejects.toThrow(/sourceAutkIds/);
      await expect(db.updateTable({ tableName: 'sites', strategy: 'replace', data: input })).rejects.toThrow(/sourceAutkIds/);
      expect(input.features[1]).not.toHaveProperty('autkId');
    }
    expect(await read('sites')).toEqual(rows);
  });
});
