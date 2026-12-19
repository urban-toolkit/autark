import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import type { FeatureCollection } from 'geojson';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { loadDb } from '../../../autk-db/src/duckdb-node';
import { applyCollectionChanges, crsToLonLat } from '@urban-toolkit/autk-core';
import { applyCsvIndicators, csvFeatureIdentity, parseIndicatorCsv, prepareCsvPoints, segmentRoadNetwork } from '../../src/urbane/src/data';

const native = vi.hoisted(() => ({ db: undefined as AsyncDuckDB | undefined }));
vi.mock('../../../autk-db/src/duckdb', () => ({ loadDb: async () => native.db }));
vi.mock('@urban-toolkit/autk-db', () => import('../../../autk-db/src/index'));
import { scoreEdits } from '../../src/urbane/src/compute-score';
import { UrbaneData } from '../../src/urbane/src/db';

let data: UrbaneData;
let workspace = 0;

beforeAll(async () => {
    native.db = await loadDb();
    vi.stubGlobal('self', globalThis);
    data = new UrbaneData();
    await data.init();
}, 120_000);

afterAll(async () => {
    await data?.db?.destroy();
    vi.unstubAllGlobals();
});

beforeEach(async () => {
    await data.db.setWorkspace(`urbane_drilldown_${++workspace}`, { crs: 'EPSG:3395', precisionGrid: 0.01 });
    const neighborhoods: FeatureCollection = { type: 'FeatureCollection', features: ['Chelsea', "Hell's Kitchen", 'Midtown'].map((name, index) => {
        const x = index * 1000;
        return { type: 'Feature', id: index, properties: { ntaname: name },
            geometry: { type: 'Polygon', coordinates: [[[x, 0], [x + 1000, 0], [x + 1000, 1000], [x, 1000], [x, 0]]] } };
    }) };
    const buildings: FeatureCollection = { type: 'FeatureCollection', features: [
        { name: 'west', x: 100 }, { name: 'east', x: 1200 }, { name: 'shared', x: 950 },
        { name: 'unmatched', x: 3200 }, { name: 'other', x: 2200 },
    ].map(({ name, x }, index) => ({ type: 'Feature', id: index + 100,
        properties: { name, height: 12, parts: [{ id: index + 100, geometryIndex: 0, height: 12 }] },
        geometry: { type: 'Polygon', coordinates: [[[x, 100], [x + 100, 100], [x + 100, 200], [x, 200], [x, 100]]] } })) };
    await data.db.loadGeojson({ outputTableName: 'surface', layerType: 'surface', sourceCrs: 'EPSG:3395',
        geojsonObject: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
            geometry: { type: 'Polygon', coordinates: [[[0, 0], [4000, 0], [4000, 1000], [0, 1000], [0, 0]]] } }] } });
    await data.db.loadGeojson({ outputTableName: 'neighborhoods', geojsonObject: neighborhoods, sourceCrs: 'EPSG:3395' });
    await data.db.loadGeojson({ outputTableName: 'table_osm_buildings', geojsonObject: buildings,
        layerType: 'buildings', sourceCrs: 'EPSG:3395' });
    await data.db.rawQuery({ query: 'SELECT *, geojson_id AS building_id FROM table_osm_buildings',
        output: { type: 'CREATE_TABLE', tableName: 'table_osm_buildings', source: 'osm', tableType: 'buildings' } });
    await data.db.spatialQuery({ tableRootName: 'table_osm_buildings', tableJoinName: 'neighborhoods' });
    await data.db.loadGeojson({ outputTableName: 'school', sourceCrs: 'EPSG:3395', layerType: 'points',
        geojsonObject: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { key: 1 },
            geometry: { type: 'Point', coordinates: [150, 150] } }] } });
    await data.db.loadGeojson({ outputTableName: 'table_osm_roads', sourceCrs: 'EPSG:3395', layerType: 'roads',
        geojsonObject: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { compute: { skyViewFactor: 0.8 } },
            geometry: { type: 'LineString', coordinates: [[100, 150], [200, 150]] } }] } });
});

it('persists segmented roads as the baseline network used by neighborhood sky-exposure joins', async () => {
    const network = segmentRoadNetwork({ type: 'FeatureCollection', features: [{ type: 'Feature', id: 'way',
        properties: { compute: { skyViewFactor: 0.8 } }, geometry: { type: 'LineString', coordinates: [[100, 150], [800, 150]] },
    }] });
    expect(network.features.length).toBeGreaterThan(1);
    await data.updateLayer('table_osm_roads', network);
    const saved = await data.getVectorLayer('table_osm_roads');
    expect(saved.features).toHaveLength(network.features.length);
    expect(new Set(saved.features.map(feature => feature.id)).size).toBe(network.features.length);
    expect(saved.features.every(feature => feature.geometry.type === 'LineString')).toBe(true);
    await data.joinNeighborhoodSkyExposure();
    const neighborhoods = await data.getLayer('neighborhoods');
    const chelsea = neighborhoods.features.find(feature => feature.properties?.ntaname === 'Chelsea')!;
    expect(chelsea.properties?.sjoin.avg['table_osm_roads.compute.skyViewFactor']).toBeCloseTo(0.8);
});

it('bounds the view by the target envelope across neighborhood boundaries and retains the site for validation', async () => {
    const all = await data.getVectorLayer('table_osm_buildings');
    const nearby = await data.nearbyBuildings(all, '104', '100');
    expect(nearby.features.map(f => f.properties?.name).sort()).toEqual(['east','other','shared','west']);
    expect(nearby.features.every(feature => all.features.includes(feature))).toBe(true);
});

it('keeps empty numeric cells missing when all nearby values are blank', async () => {
    const [lon, lat] = crsToLonLat('EPSG:3395', 150, 150);
    const {values,report} = await data.joinCsvIndicator('upload7', [[lat,lon,1,null]], 'avg', 1, 300);
    expect(report.neighborhoods.matchedFeatures).toBe(1);
    expect(values.neighborhoods.get('Chelsea')).toBeNull();
    expect(values.active_buildings.get('100')).toBeNull();
});

it('keeps zero and excludes missing observations from an uploaded average', async () => {
    const [lon, lat] = crsToLonLat('EPSG:3395',150,150);
    const rows = [0, null, 10].map((value, i) => [lat,lon,i+1,value]);
    const {values} = await data.joinCsvIndicator('upload8', rows, 'avg', 1, 300);
    expect(values.neighborhoods.get('Chelsea')).toBe(5);
    expect(values.active_buildings.get('100')).toBe(5);
});

it('spatially joins uploaded observations to both levels without changing source tables', async () => {
    const originalNeighborhoods = await data.getLayer('neighborhoods');
    const originalBuildings = await data.getLayer('table_osm_buildings');
    const csv = [[150, 150, 10], [420, 150, 30], [1250, 150, 50]].map(([x, y, value]) => {
        const [lon, lat] = crsToLonLat('EPSG:3395', x, y);
        return `${lat},${lon},${value}`;
    }).join('\n');
    const prepared = prepareCsvPoints(parseIndicatorCsv(`latitude,longitude,value\n${csv}`), 'avg', 'value');
    const joined = await data.joinCsvIndicator('upload1', prepared.rows, 'avg', 0, 300);
    const chelsea = originalNeighborhoods.features.find(feature => feature.properties?.ntaname === 'Chelsea')!;
    const west = originalBuildings.features.find(feature => feature.properties?.name === 'west')!;
    expect(joined.values.neighborhoods.get(csvFeatureIdentity(chelsea, 'neighborhoods'))).toBe(20);
    expect(joined.values.active_buildings.get(csvFeatureIdentity(west, 'active_buildings'))).toBe(20);
    expect(joined.report.neighborhoods).toEqual({ matchedFeatures: 2, totalFeatures: 3 });
    expect(joined.report.buildings).toEqual({ matchedFeatures: 3, totalFeatures: 5 });
    const distant = originalBuildings.features.find(feature => feature.properties?.name === 'unmatched')!;
    expect(joined.values.active_buildings.get(csvFeatureIdentity(distant, 'active_buildings'))).toBeNull();
    expect(await data.getLayer('neighborhoods')).toEqual(originalNeighborhoods);
    expect(await data.getLayer('table_osm_buildings')).toEqual(originalBuildings);
    expect(data.getLayersMetadata().some(layer => layer.name.startsWith('urbane_csv_'))).toBe(false);
    const counts = await data.joinCsvIndicator('upload2', prepared.rows, 'count', 0, 300);
    expect(counts.values.neighborhoods.get(csvFeatureIdentity(chelsea, 'neighborhoods'))).toBe(2);
    expect(counts.values.active_buildings.get(csvFeatureIdentity(west, 'active_buildings'))).toBe(2);
    expect(counts.values.active_buildings.get(csvFeatureIdentity(distant, 'active_buildings'))).toBe(0);
    const sums = await data.joinCsvIndicator('upload3', prepared.rows, 'sum', 0, 300);
    expect(sums.values.active_buildings.get(csvFeatureIdentity(west, 'active_buildings'))).toBe(40);
    const subset = await data.loadActiveBuildings(['school'], ['Chelsea'], 300);
    const decorated = applyCsvIndicators(subset, [{ id: 'upload2', label: 'Observations', weight: 0, lowerIsBetter: false, values: counts.values }], 'active_buildings');
    expect(decorated.features.find(feature => feature.properties?.name === 'west')?.properties?.csv.upload2).toBe(2);
});

it('cleans temporary spatial tables when the building join fails without altering either source', async () => {
    const originalNeighborhoods = await data.getLayer('neighborhoods');
    const originalBuildings = await data.getLayer('table_osm_buildings');
    const [lon, lat] = crsToLonLat('EPSG:3395', 150, 150);
    const prepared = prepareCsvPoints(parseIndicatorCsv(`latitude,longitude\n${lat},${lon}`), 'count');
    const spatialQuery = data.db.spatialQuery.bind(data.db);
    const failure = vi.spyOn(data.db, 'spatialQuery').mockImplementationOnce(spatialQuery).mockRejectedValueOnce(new Error('Building join failed'));
    try {
        await expect(data.joinCsvIndicator('upload9', prepared.rows, 'count', 0, 300)).rejects.toThrow('Building join failed');
    } finally { failure.mockRestore(); }
    expect(await data.getLayer('neighborhoods')).toEqual(originalNeighborhoods);
    expect(await data.getLayer('table_osm_buildings')).toEqual(originalBuildings);
    expect(data.getLayersMetadata().some(layer => layer.name.startsWith('urbane_csv_'))).toBe(false);
});

it.each([
    { names: ['Chelsea'], expected: ['shared', 'west'] },
    { names: ["Hell's Kitchen"], expected: ['east', 'shared'] },
    { names: ['Chelsea', "Hell's Kitchen"], expected: ['east', 'shared', 'west'] },
    { names: ['Missing neighborhood'], expected: [] },
    { names: [], expected: [] },
])('selects buildings from nested neighborhood matches for $names', async ({ names, expected }) => {
    const source = await data.getLayer('table_osm_buildings');
    expect(source.features.find(feature => feature.properties?.name === 'shared')?.properties?.sjoin.matches).toHaveLength(2);
    expect(source.features.find(feature => feature.properties?.name === 'unmatched')?.properties?.sjoin.matches).toEqual([]);
    const selected = await data.loadActiveBuildings(['school'], names, 300);
    expect(selected.features.map(feature => feature.properties?.name).sort()).toEqual(expected);
    for (const feature of selected.features) {
        expect(feature.geometry.type).toBe('GeometryCollection');
        expect(feature.properties?.parts).toHaveLength(1);
        const original = source.features.find(item => item.properties?.name === feature.properties?.name)!;
        expect(feature.properties?.parts).toEqual(original.properties?.parts);
        expect(Number.isFinite(feature.properties?.sjoin.count.school)).toBe(true);
    }
    const geometryChecks = await data.db.rawQuery<Array<{ unchanged: boolean }>>({
        query: `SELECT ST_Equals(active.geometry, original.geometry) AS unchanged
            FROM active_buildings active JOIN table_osm_buildings original
            ON (active.properties->>'name') = (original.properties->>'name')`,
        output: { type: 'RETURN_OBJECT' },
    });
    expect(geometryChecks).toHaveLength(expected.length);
    expect((geometryChecks as Array<{ unchanged: boolean }>).every(row => row.unchanged)).toBe(true);
    expect((await data.getLayer('active_buildings')).features).toEqual(selected.features);
    expect(await data.getLayer('table_osm_buildings')).toEqual(source);
});

it('populates building plot inputs and replaces the previous drill-down subset', async () => {
    const first = await data.loadActiveBuildings(['school'], ['Chelsea'], 300);
    const west = first.features.find(feature => feature.properties?.name === 'west')!;
    expect(west).toBeDefined();
    expect(west.properties?.sjoin.count.school).toBe(1);
    expect(west.properties?.sjoin.count.school_norm).toBe(1);
    expect(west.properties?.sjoin.avg['table_osm_roads.compute.skyViewFactor']).toBeCloseTo(0.8);
    const second = await data.loadActiveBuildings(['school'], ["Hell's Kitchen"], 300);
    expect(second.features.map(feature => feature.properties?.name).sort()).toEqual(['east', 'shared']);
});

it('can explicitly save just the scores of a fixed building population twice', async () => {
    const names = ['Chelsea', "Hell's Kitchen"];
    const source = await data.getLayer('table_osm_buildings');
    const base = await data.loadActiveBuildings(['school'], names, 300);
    const tableName = 'active_buildings';
    expect(base.features).toHaveLength(3);
    let current = base;
    for (const weight of [0.25, 0.75]) {
        // Simulate reordered GPU output with no source attributes in the result.
        const result: FeatureCollection = {
            type: 'FeatureCollection',
            features: base.features.map((feature, i) => ({
                ...feature, properties: { compute: { score: weight * (i + 1) / 4 } },
            })).reverse(),
        };
        const changes = scoreEdits(result);
        const preview = applyCollectionChanges(current, changes).collection;
        expect(await data.getVectorLayer(tableName)).toEqual(current);
        expect(await data.db.patchProperties({ tableName, changes })).toEqual({ matched: 3, changed: 3 });
        const saved = await data.getVectorLayer(tableName);
        expect(saved).toEqual(preview);
        expect(saved.features.map(f => f.properties?.compute.score)).toEqual([weight / 4, weight / 2, weight * 3 / 4]);
        current = saved;
    }
    expect(await data.getLayer('table_osm_buildings')).toEqual(source);
});
