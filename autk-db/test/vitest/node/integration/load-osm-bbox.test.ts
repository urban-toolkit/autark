import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { booleanPointInPolygon, point } from '@turf/turf';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadDb } from '../../../../src/duckdb-node';
import { LoadOsmFromOverpassApiUseCase } from '../../../../src/use-cases/load-osm-overpass/use-case';
import { OsmProcessingPipeline } from '../../../../src/internal/process-osm/pipeline';
import { HttpCache } from '../../../../src/http-cache';
import { boundingBoxOf, type LoadOsmParams, type LoadingPhase, type OsmElement } from '../../../../src/use-cases/load-osm-overpass/interfaces';
import { resolveWayGeometries } from '../../../../src/use-cases/load-osm-pbf/osm-pbf-parser';
import { encodeBuildingPbf, syntheticElements } from '../../../fixtures/building-pipeline';

const native = vi.hoisted(() => ({ db: undefined as AsyncDuckDB | undefined }));
vi.mock('../../../../src/duckdb', () => ({ loadDb: async () => native.db }));
import { AutkDb } from '../../../../src/db';

let client: AutkDb;
let conn: AsyncDuckDBConnection;
let pipeline: OsmProcessingPipeline;
let workspace = 0;
const bbox: [number, number, number, number] = [0, 0, 10, 10];
const extra: OsmElement[] = [
  { type: 'way', id: 801, nodes: [810, 811, 812], tags: { natural: 'coastline' } },
  ...[[5, -1], [5, 5], [5, 11]].map(([lon, lat], i) => ({ type: 'node' as const, id: 810 + i, lon, lat })),
  { type: 'way', id: 802, nodes: [820, 821], tags: { highway: 'residential' } },
  ...[[-1, 3], [9, 3]].map(([lon, lat], i) => ({ type: 'node' as const, id: 820 + i, lon, lat })),
  { type: 'way', id: 803, nodes: [830, 831, 832, 833, 830], tags: { natural: 'water', water: 'lake' } },
  ...[[1, 5], [2, 5], [2, 6], [1, 6]].map(([lon, lat], i) => ({ type: 'node' as const, id: 830 + i, lon, lat })),
  { type: 'relation', id: 600, tags: { type: 'building' }, members: [
    { type: 'way', ref: 10, role: 'part' }, { type: 'way', ref: 50, role: 'part' },
  ] },
];

beforeAll(async () => {
  native.db = await loadDb();
  conn = await native.db.connect();
  await conn.query('INSTALL spatial; LOAD spatial;');
  pipeline = new OsmProcessingPipeline(native.db, conn);
  vi.stubGlobal('self', globalThis);
  client = new AutkDb();
  await client.init();
}, 120_000);
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
afterAll(async () => {
  await (client as any)?.conn?.close();
  await conn?.close();
  await native.db?.terminate();
  vi.unstubAllGlobals();
});

async function provide(elements: OsmElement[], source: string): Promise<void> {
  if (source === 'pbf') {
    const bytes = await encodeBuildingPbf(elements);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(bytes)));
  } else {
    const inline = structuredClone(elements);
    resolveWayGeometries(inline);
    vi.spyOn(LoadOsmFromOverpassApiUseCase.prototype as any, 'fetchCombinedOsmData').mockResolvedValue({ elements: inline });
  }
}

describe('OSM loading progress', () => {
  it('reports each requested layer once, then the implicit surface and one clipping phase for Overpass', async () => {
    await client.setWorkspace(`progress_api_${++workspace}`);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ elements: [] }));
    vi.useFakeTimers();
    const progress = vi.fn();
    const params: LoadOsmParams = {
      queryArea: { bbox }, forceRefresh: true, onProgress: progress,
      autoLoadLayers: { layers: ['roads', 'parks', 'roads'] },
    };
    const loading = client.loadOsm(params);
    params.autoLoadLayers.layers.length = 0;
    params.onProgress = vi.fn();
    await vi.runAllTimersAsync();
    const result = await loading;

    expect(progress.mock.calls).toEqual([
      ['querying-osm-server'], ['downloading-osm-data'], ['processing-osm-data'], ['processing-boundaries'],
      ['loading-layer', 'roads'], ['loading-layer', 'parks'], ['loading-layer', 'surface'], ['clipping-layers'],
    ]);
    expect(params.onProgress).not.toHaveBeenCalled();
    expect(result.layers.map(layer => layer.layerType)).toEqual(['roads', 'parks']);
  });

  it('reports the surface without clipping to a phase-only PBF callback', async () => {
    await client.setWorkspace(`progress_pbf_${++workspace}`);
    await provide([], 'pbf');
    const phases: LoadingPhase[] = [];
    await client.loadOsm({ queryArea: { bbox }, pbfFileUrl: '/surface.pbf',
      autoLoadLayers: { layers: ['surface'] }, onProgress: phase => phases.push(phase) });
    expect(phases).toEqual(['downloading-osm-data', 'processing-osm-data', 'processing-boundaries', 'loading-layer']);
  });
});

describe('OSM surface is mandatory, coastal and shared by both sources', () => {
  it.each(['api', 'pbf'])('loads bbox with %s, discards partially contained buildings and retains an internal mask for later imports', async source => {
    await client.setWorkspace(`bbox_${++workspace}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 });
    await provide([...structuredClone(syntheticElements), ...extra], source);
    const result = await client.loadOsm({ queryArea: { bbox }, ...(source === 'pbf' ? { pbfFileUrl: '/bbox.pbf' } : {}),
      autoLoadLayers: { layers: ['buildings', 'roads', 'water'] } });
    expect(result.layers.map(layer => layer.layerType)).toEqual(['buildings', 'roads', 'water']);
    expect(client.getLayersMetadata().map(layer => layer.type)).toEqual(['buildings', 'roads', 'water']);
    const surface = await client.getLayer('table_osm_surface');
    expect(surface.features).toHaveLength(1);
    expect(booleanPointInPolygon(point([2, 8]), surface.features[0] as any)).toBe(true);
    expect(booleanPointInPolygon(point([8, 8]), surface.features[0] as any)).toBe(false);
    const buildings = await client.getLayer('table_osm_buildings');
    // Keep the grouped building, removing only its member outside the bbox.
    const building = buildings.features.find(feature => feature.properties?.osmRelation?.id === '600')!;
    expect(building.properties?.parts.map((part: any) => [part.id, part.geometryIndex])).toEqual([[10, 0]]);
    expect(building.geometry).toMatchObject({ type: 'GeometryCollection', geometries: [expect.any(Object)] });
    expect(buildings.features.map(feature => feature.id)).not.toContain(20); // crosses coastal surface
    expect(buildings.features.map(feature => feature.id)).not.toContain(30);
    expect(buildings.features.map(feature => feature.id)).not.toContain(40);
    const road = await client.getLayer('table_osm_roads');
    expect(road.features[0].geometry).toMatchObject({ type: 'LineString', coordinates: [[0, 3], [5, 3]] });
    expect((await client.getLayer('table_osm_water')).features).toHaveLength(2); // explicit lake + inferred coastal water
    await client.loadGeojson({ outputTableName: 'later', layerType: 'points', sourceCrs: 'EPSG:4326',
      geojsonObject: { type: 'FeatureCollection', features: [2, 8].map(x => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [x, 8] }, properties: {} })) } });
    expect((await client.getLayer('later')).features).toHaveLength(1);
    expect(client.getTablesMetadata().some(table => ['table_osm', 'table_osm_boundaries'].includes(table.name))).toBe(false);
  });

  it.each(['api', 'pbf'])('reindexes surviving grouped building parts and OSM element export through %s', async source => {
    await client.setWorkspace(`reindexed_bbox_${++workspace}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 });
    const elements = structuredClone(syntheticElements);
    for (const element of elements) {
      if (element.type !== 'node') continue;
      if (element.id >= 100 && element.id <= 103) element.lon! += 20;
      if (element.id >= 500 && element.id <= 503) { element.lon! -= 20; element.lat! -= 20; }
    }
    elements.push({ type: 'relation', id: 600, tags: { type: 'building' }, members: [
      { type: 'way', ref: 10, role: 'part' }, { type: 'way', ref: 50, role: 'part' },
    ] });
    await provide(elements, source);
    await client.loadOsm({ queryArea: { bbox }, ...(source === 'pbf' ? { pbfFileUrl: '/reindexed.pbf' } : {}),
      autoLoadLayers: { layers: ['buildings'] } });
    const building = (await client.getLayer('table_osm_buildings')).features.find(feature => feature.properties?.osmRelation?.id === '600')!;
    expect(building.properties?.parts.map((part: any) => [part.id, part.geometryIndex])).toEqual([[50, 0]]);
    if (building.geometry?.type !== 'GeometryCollection') throw new Error('Expected building parts');
    expect(building.geometry.geometries).toHaveLength(1);
    expect((await conn.query(`SELECT ST_Equals(ST_GeomFromGeoJSON('${JSON.stringify(building.geometry.geometries[0])}'),
      ST_GeomFromText('POLYGON((0 0,1 0,1 1,0 1,0 0))')) AS unchanged`)).toArray()[0].unchanged).toBe(true);
    const exported = await client.getLayer('table_osm_buildings', { osmElements: true });
    expect(exported.features.some(feature => feature.id === 'way/10')).toBe(false);
    expect(exported.features.find(feature => feature.id === 'way/50')?.geometry).toEqual(
      building.geometry.geometries[0]);
  });

  it.each(['api', 'pbf'])('keeps only fully contained bbox buildings without cutting them through %s', async source => {
    await client.setWorkspace(`contained_bbox_${++workspace}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 });
    await provide(structuredClone(syntheticElements), source);
    await client.loadOsm({ queryArea: { bbox }, ...(source === 'pbf' ? { pbfFileUrl: '/contained.pbf' } : {}),
      autoLoadLayers: { layers: ['buildings'] } });
    const buildings = await client.getLayer('table_osm_buildings');
    expect(buildings.features.map(feature => feature.id).sort()).toEqual([10, 40]);
    expect(buildings.features.find(feature => feature.id === 10)?.properties?.parts).toHaveLength(2);
    expect(buildings.features.map(feature => feature.id)).not.toContain(30); // crosses bbox
  });

  it.each(['api', 'pbf'])('intersects administrative geometry with coastline for %s and exposes requested surface', async source => {
    await client.setWorkspace(`named_coast_${++workspace}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 });
    await provide([...structuredClone(syntheticElements), ...extra], source);
    await client.loadOsm({ queryArea: { geocodeArea: 'Fixture', areas: ['Test District'] },
      ...(source === 'pbf' ? { pbfFileUrl: '/named.pbf' } : {}), autoLoadLayers: { layers: ['surface', 'buildings'] } });
    expect(client.getLayersMetadata().map(layer => layer.type)).toEqual(['surface', 'buildings']);
    const surface = (await client.getLayer('table_osm_surface')).features[0];
    expect(booleanPointInPolygon([2, 2], surface as any)).toBe(true);
    expect(booleanPointInPolygon([8, 1], surface as any)).toBe(false); // sea within administrative triangle
    expect(booleanPointInPolygon([4, 8], surface as any)).toBe(false); // land outside administrative triangle
  });

  it.each(['api', 'pbf'])('warns and uses the full bbox for empty %s data', async source => {
    await client.setWorkspace(`empty_bbox_${++workspace}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 });
    await provide([], source);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await client.loadOsm({ queryArea: { bbox }, ...(source === 'pbf' ? { pbfFileUrl: '/empty.pbf' } : {}),
      autoLoadLayers: { layers: ['buildings', 'roads', 'water', 'parks'] } });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/No coastline available/));
    for (const layer of client.getLayersMetadata()) expect((await client.getLayer(layer.name)).features).toEqual([]);
    expect(booleanPointInPolygon([9, 9], (await client.getLayer('table_osm_surface')).features[0] as any)).toBe(true);
  });

  it.each(['api', 'pbf'])('handles #112 empty parks without losing other layers through %s', async source => {
    const box: [number, number, number, number] = [-87.8, 42.05, -87.78, 42.06];
    const house: OsmElement[] = [
      { type: 'way', id: 201, nodes: [11, 12, 13, 14, 11], tags: { building: 'house' } },
      ...[[42.0525, -87.7945], [42.0525, -87.7942], [42.0527, -87.7942], [42.0527, -87.7945]]
        .map(([lat, lon], i) => ({ type: 'node' as const, id: 11 + i, lat, lon })),
    ];
    const requests: Array<Array<'buildings' | 'parks' | 'surface'>> = [
      ['buildings', 'parks'], ['parks'], ['buildings', 'parks', 'surface'],
    ];
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const layers of requests) {
      await client.setWorkspace(`empty_parks_${++workspace}`);
      await provide(layers.includes('buildings') ? house : [], source);
      const result = await client.loadOsm({ queryArea: { bbox: box },
        ...(source === 'pbf' ? { pbfFileUrl: '/empty-parks.pbf' } : {}), autoLoadLayers: { layers } });
      expect(result.layers.map(layer => layer.layerType)).toEqual(layers);
      expect(client.getLayersMetadata().map(layer => layer.type)).toEqual(layers);
      expect(client.getTablesMetadata().find(table => table.name === 'table_osm_parks')?.boundingBox).toBeUndefined();
      expect((await client.getLayer('table_osm_parks')).features).toEqual([]);
      expect(await client.getTable('table_osm_parks')).toEqual([]);
      expect((await client.getLayer('table_osm_surface')).features).toHaveLength(1);
      if (layers.includes('buildings')) {
        expect((await client.getLayer('table_osm_buildings')).features.map(feature => feature.id)).toEqual([201]);
      }
    }
  });

  it.each(['api', 'pbf'])('warns and falls back on incomplete %s coastline', async source => {
    await client.setWorkspace(`invalid_coast_${++workspace}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 });
    const elements = structuredClone(extra).filter(element => element.id !== 600);
    elements.find(element => element.id === 810)!.lat = 1;
    elements.find(element => element.id === 812)!.lat = 9;
    await provide(elements, source);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await client.loadOsm({ queryArea: { bbox }, ...(source === 'pbf' ? { pbfFileUrl: '/invalid.pbf' } : {}), autoLoadLayers: { layers: ['surface'] } });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Cannot reconstruct coastline surface/));
    expect(booleanPointInPolygon([9, 9], (await client.getLayer('table_osm_surface')).features[0] as any)).toBe(true);
  });

  it('clears internal-mask metadata when explicitly removing the surface', async () => {
    await client.setWorkspace(`removed_mask_${++workspace}`);
    await provide([], 'api');
    await client.loadOsm({ queryArea: { bbox }, autoLoadLayers: { layers: ['roads'] } });
    const surface = 'table_osm_surface';
    expect(client.getTablesMetadata().map(table => table.name)).toContain(surface);
    expect(client.getLayersMetadata().map(table => table.name)).not.toContain(surface);
    await client.removeLayer(surface);
    expect(client.getTablesMetadata().map(table => table.name)).not.toContain(surface);
    // Reusing the name must neither hide the new layer nor clip it against the dropped mask.
    await client.loadGeojson({ outputTableName: surface, geojsonObject: {
      type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 1] } }],
    } });
    expect(client.getLayersMetadata().map(table => table.name)).toContain(surface);
    expect((await client.getLayer(surface)).features).toHaveLength(1);
  });

  it('rejects invalid bbox before network calls in both sources', async () => {
    await client.setWorkspace(`invalid_bbox_${++workspace}`);
    const fetch = vi.spyOn(globalThis, 'fetch');
    for (const values of [[0, 0, 1], Array(4), [1, 0, 0, 1], [0, 1, 1, 0], [NaN, 0, 1, 1], [0, 0, Infinity, 1], [-181, 0, 1, 1], [0, -91, 1, 1], [170, 0, -170, 1]]) {
      for (const pbfFileUrl of [undefined, '/invalid.pbf']) {
        await expect(client.loadOsm({ queryArea: { bbox: values as typeof bbox }, pbfFileUrl, autoLoadLayers: { layers: ['surface'] } })).rejects.toThrow(/queryArea.bbox/);
      }
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('handles projected bbox and coastline in the default workspace CRS', async () => {
    await client.setWorkspace(`projected_bbox_${++workspace}`);
    await provide(extra.filter(element => element.id !== 600), 'api');
    await client.loadOsm({ queryArea: { bbox: [0, 0, 10, 10] }, autoLoadLayers: { layers: ['surface', 'roads'] } });
    const extent = await client.getBoundingBoxFromLayer('table_osm_surface');
    expect(extent.maxLon).toBeCloseTo(556597.45, 1);
    expect(extent.maxLat).toBeGreaterThan(1_000_000);
    expect((await client.getLayer('table_osm_roads')).features).toHaveLength(1);
  });
});

describe('bbox Overpass acquisition and cache', () => {
  it('generates balanced building tag filters for both bbox and named queries', () => {
    const api = new LoadOsmFromOverpassApiUseCase(conn, pipeline) as any;
    const box = boundingBoxOf({ bbox });
    const named = { geocodeArea: 'Fixture', areas: ['Test District'] };
    const queries = [api.buildLayerGroupQuery({ bbox }, ['buildings']), api.buildLayerGroupQuery(named, ['buildings']),
      ...api.buildBuildingsTileQueries({ bbox }, box), ...api.buildBuildingsTileQueries(named, box)];
    for (const query of queries) {
      // Ignore quoted tag values/regexes, which may legitimately contain brackets.
      const syntax = query.replace(/"(?:\\.|[^"\\])*"/g, '""');
      let depth = 0;
      for (const token of syntax) {
        if (token === '[') depth++;
        if (token === ']') depth--;
        expect(depth, query).toBeGreaterThanOrEqual(0);
      }
      expect(depth, query).toBe(0);
    }
  });

  it('outputs the selected bbox relations, not the untouched default set', () => {
    const api = new LoadOsmFromOverpassApiUseCase(conn, pipeline) as any;
    const query = api.buildLayerGroupQuery({ bbox }, ['buildings']);
    expect(query).toMatch(/\(\s*\.dataRelations;\s*\);\s*out body;/);
  });

  it('includes the server parse error in a non-retryable HTTP error', async () => {
    const api = new LoadOsmFromOverpassApiUseCase(conn, pipeline) as any;
    vi.spyOn(api, 'waitForSlot').mockResolvedValue(undefined);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
      '<html><body><p>Error: line 4: parse error: unexpected closing bracket.</p></body></html>',
      { status: 400, statusText: 'Bad Request' },
    ));
    await expect(api.fetchWithRetry('[out:json];way["building"]];out;')).rejects.toThrow(
      'Overpass API error: 400 Bad Request: Error: line 4: parse error: unexpected closing bracket.',
    );
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('acquires coastlines for named areas even when only surface is requested', async () => {
    const api = new LoadOsmFromOverpassApiUseCase(conn, pipeline) as any;
    const requests: string[] = [];
    const boundaries = structuredClone(syntheticElements).filter(element => element.id === 900 || element.id === 901 || element.id === 800 || (element.id >= 700 && element.id <= 703));
    resolveWayGeometries(boundaries);
    vi.spyOn(api, 'fetchWithRetry').mockImplementation(async input => {
      const query = String(input);
      requests.push(query);
      return new Response(JSON.stringify({ elements: query.includes('relation["name"') ? boundaries : [] }));
    });
    vi.useFakeTimers();
    const run = api.fetchCombinedOsmData({ geocodeArea: 'Fixture', areas: ['Test District'] }, ['surface'], undefined, true);
    await vi.runAllTimersAsync();
    await run;
    expect(requests).toHaveLength(2);
    expect(requests[0]).toContain('relation["name"="Test District"]');
    expect(requests[1]).toContain('way["natural"="coastline"](0,0,10,10)');
    expect(requests[1]).not.toContain('area[');
    expect(requests[1]).not.toContain('dataRelations');
  });

  it('fetches coastlines, bbox tiles with complete members, and invalidates pre-coastline cache', async () => {
    const api = new LoadOsmFromOverpassApiUseCase(conn, pipeline) as any;
    const requests: string[] = [];
    const elements = [{ type: 'way', id: 1, nodes: [1, 2], geometry: [{ lon: 5, lat: -1 }, { lon: 5, lat: 11 }], tags: { natural: 'coastline' } }];
    vi.spyOn(api, 'fetchWithRetry').mockImplementation(async input => {
      const query = String(input);
      requests.push(query);
      return new Response(JSON.stringify({ elements }));
    });
    const cache = new Map<string, unknown>();
    vi.spyOn(HttpCache.prototype, 'get').mockImplementation(async key => cache.get(key) ?? null);
    vi.spyOn(HttpCache.prototype, 'set').mockImplementation(async (key, value) => { cache.set(key, value); });
    vi.useFakeTimers();
    const run = api.fetchCombinedOsmData({ bbox }, ['buildings']);
    await vi.runAllTimersAsync();
    const response = await run;
    expect(requests).toHaveLength(5);
    expect(requests[0]).toContain('way["natural"="coastline"](0,0,10,10)');
    for (const query of requests.slice(1)) {
      expect(query).not.toContain('area[');
      expect(query).toContain('relation["type"="building"]');
      expect(query).toContain('way(r.dataRelations)');
    }
    expect(response.elements).toHaveLength(1);
    await api.fetchCombinedOsmData({ bbox }, ['buildings']);
    expect(requests).toHaveLength(5);
    const refresh = api.fetchCombinedOsmData({ bbox }, ['buildings'], undefined, true);
    await vi.runAllTimersAsync();
    await refresh;
    expect(requests).toHaveLength(10);
    expect(api.getCacheKey({ bbox }, ['roads'])).not.toBe(api.getCacheKey({ bbox }, ['buildings']));
    expect(api.getCacheKey({ bbox: [0, 0, 9, 10] }, ['buildings'])).not.toBe(api.getCacheKey({ bbox }, ['buildings']));
    expect(api.getCacheKey({ geocodeArea: 'Fixture', areas: ['Test District'] }, ['buildings'])).toContain('v5');
    expect(boundingBoxOf({ bbox })).toEqual({ west: 0, south: 0, east: 10, north: 10 });
  });
});

it('stitches reversed lake segments, assigns a hole to the right lake and skips a broken relation', async () => {
  await client.setWorkspace('lake_segments', { crs: 'EPSG:4326', precisionGrid: 1e-7 });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const coordinates = [
    [1, 1], [3, 1], [3, 3], [1, 3],
    [5, 1], [9, 1], [9, 5], [5, 5],
    [6, 2], [8, 2], [8, 4], [6, 4],
  ];
  const segments = [[1, 2, 3], [5, 6, 7], [1, 4, 3], [5, 8, 7], [9, 10, 11, 12, 9]];
  const tags = { type: 'multipolygon', natural: 'water' };
  await provide([
    ...coordinates.map(([lon, lat], i) => ({ type: 'node' as const, id: i + 1, lon, lat })),
    ...segments.map((nodes, i) => ({ type: 'way' as const, id: i + 10, nodes })),
    { type: 'relation', id: 100, tags, members: segments.map((_, i) =>
      ({ type: 'way' as const, ref: i + 10, role: i === 4 ? 'inner' : 'outer' })) },
    { type: 'relation', id: 101, tags, members: [{ type: 'way', ref: 10, role: 'outer' }] },
  ], 'pbf');
  await client.loadOsm({ pbfFileUrl: '/lakes.pbf', queryArea: { bbox }, autoLoadLayers: { layers: ['water'] } });
  const { features } = await client.getLayer('table_osm_water');
  expect(features.map(f => f.id)).toEqual([100]);
  const lakes = features[0].geometry;
  if (lakes?.type !== 'MultiPolygon') throw new Error('Expected two lakes');
  expect(lakes.coordinates).toHaveLength(2);
  expect(booleanPointInPolygon([2, 2], lakes)).toBe(true);
  expect(booleanPointInPolygon([5.5, 2], lakes)).toBe(true);
  expect(booleanPointInPolygon([7, 3], lakes)).toBe(false);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('water: 1 relations skipped'));
});
