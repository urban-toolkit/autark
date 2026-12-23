import { lowerManhattanPbf, serveLowerManhattan } from '../../../fixtures/lower-manhattan';
import { readOsmPbf } from '@osmix/pbf';
import { describe, expect, it, vi } from 'vitest';
import { useDatabase } from '../../../fixtures/database';
import { continentalElements } from '../../../fixtures/building-pipeline';
import { blockToElements } from '../../../../src/use-cases/load-osm-pbf/osm-pbf-parser';
import { LoadOsmFromOverpassApiUseCase } from '../../../../src/use-cases/load-osm-overpass/use-case';
import type { OsmElement } from '../../../../src/use-cases/load-osm-overpass/interfaces';
import { OsmProcessingPipeline } from '../../../../src/internal/process-osm/pipeline';

const client = useDatabase();

describe('Lower Manhattan offline extract', () => {
  it('completes the gallery PBF through the public API despite invalid geometry and conflicting ownership', async () => {
    await client.setWorkspace('gallery_buildings');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const split = vi.spyOn(OsmProcessingPipeline.prototype, 'splitCombinedResponse');
    await serveLowerManhattan();
    const result = await client.loadOsm({ pbfFileUrl: '/lower_mnt.osm.pbf',
      queryArea: { geocodeArea: 'New York', areas: ['Battery Park City', 'Financial District'] },
      autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] } });
    expect(result.layers).toHaveLength(5);
    const output = await client.getLayer('table_osm_buildings');
    expect(output.features.length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Skipping OSM building part 3361059.*invalid geometry/));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Skipping OSM building part 17894885.*invalid geometry/));
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Skipping OSM building relations 2100893, 3495011.*conflicting ownership/));
    for (const id of [812927889,812917195]) {
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`Skipping OSM building part ${id}.*location=underground`)));
      expect(output.features.some(feature => feature.properties?.parts.some((part: any) => part.id === id))).toBe(false);
    }
    const federal = output.features.find(feature => feature.properties?.parts.some((part: any) => part.id === 277904718));
    const hotel = output.features.find(feature => feature.properties?.parts.some((part: any) => part.id === 278039445));
    expect(federal).toBeDefined();
    expect(hotel).toBeDefined();
    expect(federal!.id).not.toBe(hotel!.id);
    // Home Insurance Plaza's outline touches 66 John Street but belongs to the two tower parts.
    const plaza = output.features.find(feature => feature.properties?.osmRelation?.id === '2104855');
    expect(plaza?.properties?.osmRelation.inferredOutline).toEqual({ id: '278039452', method: 'name-and-footprint' });
    expect(plaza?.properties?.parts.map((part: { id: number }) => part.id)).toEqual([157373071, 157373076, 278039452]);
    const neighbor = output.features.find(feature => feature.properties?.parts.some((part: { id: number }) => part.id === 286245287));
    expect(neighbor?.id).toBe(286245287);
    for (const [relationId, orphanIds, outlineId, partCount] of [
      ['11518958', [3845959,289386871], 277904717, 21], // Barclay Tower
      ['3494930', [260429306,260429356], 42455776, 38], // One Financial Square
    ] as const) {
      const building = output.features.find(feature => feature.properties?.osmRelation?.id === relationId);
      expect(building).toBeDefined();
      expect(building!.properties?.parts).toHaveLength(partCount);
      expect(building!.properties?.parts.map((part: any) => part.id)).toEqual(expect.arrayContaining([...orphanIds,outlineId]));
      expect(building!.properties?.osmRelation.inferredParts).toEqual(orphanIds.map(id => ({ id: String(id), method: 'outline-containment' })));
      for (const id of orphanIds) {
        expect(output.features.filter(feature => feature.properties?.parts.some((part: any) => part.id === id))).toHaveLength(1);
      }
    }
    expect(client.getTablesMetadata().some(table => table.name === 'table_osm' || table.name === 'table_osm_boundaries')).toBe(false);
    expect(await client.rawQuery({
      query: `SELECT COUNT(*)::INTEGER AS invalid FROM ${client.getCurrentWorkspace()}.table_osm_buildings
        WHERE NOT ST_IsValid(geometry)`,
      output: { type: 'RETURN_OBJECT' },
    })).toEqual([{ invalid: 0 }]);
    // Replay exactly the same selected snapshot as Overpass relations + inline ways.
    // This isolates source decoding from live OSM updates and incomplete local extracts.
    const layers = ['surface', 'parks', 'water', 'roads', 'buildings'] as const;
    const expected = new Map();
    for (const layer of layers) {
      const collection = await client.getLayer(`table_osm_${layer}`);
      expected.set(layer, collection.features.map(withoutSessionId).sort((a,b) => Number(a.id)-Number(b.id)));
    }
    const inline = structuredClone(split.mock.calls[0][0]);
    inline.elements = inline.elements.filter(element => element.type !== 'node');
    vi.spyOn(LoadOsmFromOverpassApiUseCase.prototype as any, 'fetchCombinedOsmData').mockResolvedValue(inline);
    await client.setWorkspace('gallery_api_replay');
    await client.loadOsm({ queryArea: { geocodeArea: 'New York', areas: ['Battery Park City', 'Financial District'] },
      forceRefresh: true, autoLoadLayers: { layers: [...layers] } });
    for (const layer of layers) {
      const collection = await client.getLayer(`table_osm_${layer}`);
      expect(collection.features.map(withoutSessionId).sort((a,b) => Number(a.id)-Number(b.id))).toEqual(expected.get(layer));
    }
  }, 120_000);

  it('decodes the real Continental Center fixture from the gallery PBF without changing its members', async () => {
    const { blocks } = await readOsmPbf(await lowerManhattanPbf());
    const expectedKeys = new Set(continentalElements.map(element => `${element.type}/${element.id}`));
    const selected: OsmElement[] = [];
    for await (const block of blocks) {
      selected.push(...blockToElements(block).filter(element => expectedKeys.has(`${element.type}/${element.id}`)));
    }
    expect(selected).toHaveLength(23); // relation + 2 ways + 20 nodes
    expect(selected).toEqual(expect.arrayContaining(continentalElements));
  }, 30_000);
});

function withoutSessionId<T extends object>(feature: T & { autkId?: number }) {
  const data = { ...feature };
  delete data.autkId;
  return data;
}
