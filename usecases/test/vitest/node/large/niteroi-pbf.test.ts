import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { loadCity } from '../../../fixtures/city';
import { BAND_COUNT, NITEROI_AREA, NITEROI_PBF } from '../../../../src/niteroi/config';

it('loads Niterói offline and joins the thermal time series to its roads', async () => {
    const { db, water, warn } = await loadCity('niteroi', NITEROI_PBF, NITEROI_AREA, ['surface', 'parks', 'water', 'roads']);
    expect(warn.mock.calls.some(([message]) => /Cannot reconstruct coastline|No coastline available/.test(String(message)))).toBe(false);
    expect(water.features.some(feature => feature.properties?.generated === 'coastline')).toBe(true);
    const rasterBytes = await readFile(new URL('../../../../public/data/niteroi_lst_verao_2001_2024.tif', import.meta.url));
    const roadsBefore = await db.getLayer('table_osm_roads');
    const raster = await db.loadGeoTiff({ outputTableName: 'lst', geotiffArrayBuffer: new Uint8Array(rasterBytes).buffer });
    expect(raster.bands).toHaveLength(BAND_COUNT);
    await db.spatialQuery({ tableRootName: 'table_osm_roads', tableJoinName: 'lst', near: { distance: 1000 },
        groupBy: Array.from({ length: BAND_COUNT }, (_, i) => ({ column: `band_${i + 1}`, aggregateFn: 'avg' as const })) });
    const roads = await db.getLayer('table_osm_roads');
    expect(roads.features).toHaveLength(roadsBefore.features.length);
    expect(roads.features.some(feature => feature.properties?.sjoin?.avg?.['lst.band_1'] > 0)).toBe(true);
    const bands = Array.from({ length: BAND_COUNT }, (_, i) =>
        `COALESCE(json_extract(properties, '$.sjoin.avg."lst.band_${i + 1}"')::DOUBLE, 0)`);
    await db.rawQuery({ query: `SELECT geometry, json_merge_patch(properties, json_object('lst_timeseries', [${bands.join(', ')}])) properties FROM table_osm_roads`,
        output: { type: 'CREATE_TABLE', tableName: 'table_osm_roads', source: 'osm', tableType: 'roads' } });
    const series = (await db.getLayer('table_osm_roads')).features.map(feature => feature.properties?.lst_timeseries);
    expect(series.every(values => values.length === BAND_COUNT && values.every(Number.isFinite))).toBe(true);
    expect(series.some(values => values.some((value: number) => value > 0))).toBe(true);
}, 600_000);
