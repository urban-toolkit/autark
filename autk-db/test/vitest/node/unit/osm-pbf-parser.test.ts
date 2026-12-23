import { expect, it } from 'vitest';
import type { OsmPbfBlock } from '@osmix/pbf';
import { blockToElements, resolveWayGeometries } from '../../../../src/use-cases/load-osm-pbf/osm-pbf-parser';

it('decodes regular/dense nodes, delta refs, tags and relation roles', () => {
  const block: OsmPbfBlock = {
    stringtable: ['', 'building', 'yes', 'height', '12', 'name', 'Test District', 'outer'].map(value => new TextEncoder().encode(value)),
    primitivegroup: [{
      nodes: [{ id: 9, lat: 2e7, lon: 3e7, keys: [], vals: [] }],
      dense: { id: [1, 1, 1], lat: [0, 0, 1e7], lon: [0, 1e7, -1e7], keys_vals: [0, 5, 6, 0, 0] },
      ways: [{ id: 10, keys: [1, 3], vals: [2, 4], refs: [1, 1, 1, -2] }],
      relations: [{ id: 900, keys: [5], vals: [6], memids: [10], roles_sid: [7], types: [1] }],
    }],
  };
  const elements = blockToElements(block);
  expect(elements.filter(element => element.type === 'node').map(element => [element.id, element.lon, element.lat]))
    .toEqual([[9, 3, 2], [1, 0, 0], [2, 1, 0], [3, 0, 1]]);
  expect(elements.filter(element => element.type === 'node' && element.tags).map(node => [node.id, node.tags]))
    .toEqual([[2, { name: 'Test District' }]]);
  const way = elements.find(element => element.type === 'way')!;
  expect(way.nodes).toEqual([1, 2, 3, 1]);
  expect(way.tags).toEqual({ building: 'yes', height: '12' });
  expect(elements.find(element => element.type === 'relation')?.members).toEqual([{ type: 'way', ref: 10, role: 'outer' }]);
  resolveWayGeometries(elements);
  expect(way.geometry).toEqual([{ lon: 0, lat: 0 }, { lon: 1, lat: 0 }, { lon: 0, lat: 1 }, { lon: 0, lat: 0 }]);
});
