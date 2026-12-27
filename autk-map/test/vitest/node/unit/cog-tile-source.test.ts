import { afterEach, describe, expect, it, vi } from 'vitest';
import { crsToLonLat, lonLatToCrs, reprojectBounds } from '@urban-toolkit/autk-core';
import { createCogTileSource } from '../../../../src/cog-tile-source';
import type { CogTileSourceOptions } from '../../../../src/cog-tile-source';
import { tileMercatorBounds } from '../../../../src/tile-index';
import { cogFixture, cogResponse } from '../../../fixtures/cog';
import type { CogFixtureOptions } from '../../../fixtures/cog';

const tile = { z: 10, x: 301, y: 385 };
const { minX, minY, maxX, maxY } = tileMercatorBounds(tile);
const bounds = [minX, minY, maxX, maxY] as const;
const signal = new AbortController().signal;

function open(fixture: Partial<CogFixtureOptions> = {}, options: Partial<CogTileSourceOptions> = {}) {
    const bytes = cogFixture({ bounds, ...fixture });
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => cogResponse(bytes, init));
    return createCogTileSource({ url: 'https://cog.test/a.tif', attribution: 'Test', tileSize: 32, ...options });
}

afterEach(() => vi.unstubAllGlobals());

describe('COG tile source', () => {
    it('reads every band onto the tile grid', async () => {
        const tileBands = (await (await open()).loadBands(tile, signal))!;
        expect([tileBands.width, tileBands.height, tileBands.bands.length]).toEqual([32, 32, 2]);
        expect(tileBands.bands[0]![5 * 32 + 7]).toBe(507);
        expect(tileBands.bands[1]![31 * 32 + 31]).toBe(-3131);
    });

    it('reads an overview for a distant tile and leaves the rest of the tile missing', async () => {
        const source = await open();
        const parent = { z: 9, x: tile.x >> 1, y: tile.y >> 1 };
        const [band] = (await source.loadBands(parent, signal))!.bands;
        // The file fills the southeast quarter: tile.x and tile.y are odd.
        expect(band![16 * 32 + 16]).toBe(1000);
        expect(band![31 * 32 + 31]).toBe(1000 + 1515);
        expect(band![0]).toBeNaN();
        expect(band!.filter(Number.isFinite)).toHaveLength(256);
    });

    it('returns null for a tile outside the file', async () => {
        expect(await (await open()).loadBands({ ...tile, x: tile.x + 1 }, signal)).toBeNull();
    });

    it.each([4326, 32618])('reprojects a file in EPSG:%i', async epsg => {
        const crs = `EPSG:${epsg}`;
        const [w, s, e, n] = reprojectBounds(bounds, 'EPSG:3857', crs);
        const source = await open({ epsg, bounds: [w!, s!, e!, n!], sizes: [32] });
        const [band] = (await source.loadBands(tile, signal))!.bands;
        for (const [row, column] of [[3, 4], [16, 16], [28, 25]] as const) {
            const step = (maxX - minX) / 32;
            const [lon, lat] = crsToLonLat('EPSG:3857', minX + (column + 0.5) * step, maxY - (row + 0.5) * step);
            const [x, y] = lonLatToCrs(crs, lon, lat);
            const expected = 100 * Math.floor((n! - y) / (n! - s!) * 32) + Math.floor((x - w!) / (e! - w!) * 32);
            expect(band![row * 32 + column]).toBe(expected);
            expect(await source.identify(lon, lat)).toEqual([expected, -expected]);
        }
    });

    it('treats the no-data value as missing, and selects bands', async () => {
        const source = await open({ noData: -507 }, { bands: [1, 0] });
        const { bands } = (await source.loadBands(tile, signal))!;
        expect(bands[0]![5 * 32 + 7]).toBeNaN();
        expect(bands[1]![5 * 32 + 7]).toBe(507);
        const step = (maxX - minX) / 32;
        const [lon, lat] = crsToLonLat('EPSG:3857', minX + 7.5 * step, maxY - 5.5 * step);
        expect(await source.identify(lon, lat)).toEqual([null, 507]);
        expect(await source.identify(0, 0)).toBeNull();
    });

    it('places a PixelIsPoint grid by its pixel centers', async () => {
        const [band] = (await (await open({ pixelIsPoint: true })).loadBands(tile, signal))!.bands;
        expect(band![0]).toBe(0);
        expect(band![31 * 32 + 31]).toBe(3131);
    });

    it('limits the zoom to what the resolutions cover', async () => {
        expect(await open()).toMatchObject({ minZoom: 7, maxZoom: 10 });
        expect(await open({}, { minZoom: 3, maxZoom: 12 })).toMatchObject({ minZoom: 3, maxZoom: 12 });
    });

    it('captures the band selection before opening and honors cancellation for tiles and points', async () => {
        const bands = [1];
        const opening = open({}, { bands });
        bands[0] = 0;
        const source = await opening;
        expect(source.bandCount).toBe(1);
        const data = await source.loadBands(tile, signal);
        expect(data!.bands[0][32]).toBe(-100);
        const aborted = AbortSignal.abort();
        await expect(source.loadBands(tile, aborted)).rejects.toMatchObject({ name: 'AbortError' });
        await expect(source.identify(0, 0, aborted)).rejects.toMatchObject({ name: 'AbortError' });
        await expect(open({}, { tileSize: 0 })).rejects.toThrow(/tileSize/);
    });

    it('rejects a missing file, band or CRS', async () => {
        await expect(open({}, { bands: [2] })).rejects.toThrow(/bands/);
        await expect(open({ epsg: 9999 })).rejects.toThrow(/EPSG:9999/);
        vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
        await expect(createCogTileSource({ url: 'https://cog.test/b.tif', attribution: 'Test' })).rejects.toThrow();
    });
});
