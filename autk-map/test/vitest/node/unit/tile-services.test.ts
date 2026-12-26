import { describe, expect, it } from 'vitest';
import { registerCrs } from '@urban-toolkit/autk-core';
import { wms, arcgisImage, arcgisMap } from '../../../../src/tile-services';
import { expandTileUrl, resolveTileSource, tileImageExtent, tileSourceId, type TileSource } from '../../../../src/tile-source';
import { resolveTerrainTileSource } from '../../../../src/terrain-tile-source';
import { buildTileFrame } from '../../../../src/tile-frame';

const service = { url: '/wms?token=a%2Bb&bbox=old&SRS=old', attribution: 'City', layers: ['city:roads', 'A & B'] };
const tile = { x: 0, y: 0, z: 1 };
const request = (source: TileSource) => new URL(expandTileUrl(resolveTileSource(source), tile), 'https://example.org');
const box = (source: TileSource) => request(source).searchParams.get('BBOX')!.split(',').map(Number);

describe('image service sources', () => {
  it('creates an ordinary tile source, replacing managed parameters and encoding provider values', () => {
    const source = wms({ ...service, styles: ['', 'a&b'], tileSize: 512, minZoom: 1, maxZoom: 20, theme: 'light' });
    expect(resolveTileSource(source)).toMatchObject({ tileSize: 512, minZoom: 1, maxZoom: 20, theme: 'light', attribution: [{ text: 'City' }] });
    expect(Object.fromEntries(request(source).searchParams)).toEqual({
      token: 'a+b', SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.3.0', LAYERS: 'city:roads,A & B', STYLES: ',a&b',
      CRS: 'EPSG:3857', WIDTH: '512', HEIGHT: '512', FORMAT: 'image/png', TRANSPARENT: 'TRUE',
      BBOX: '-20037508.342789244,0,0,20037508.342789244',
    });
    expect(request(wms({ ...service, layers: ['{bbox}'] })).searchParams.get('LAYERS')).toBe('{bbox}');
  });

  it('uses the WMS version and axis order for geographic coordinates', () => {
    const options = { ...service, crs: 'EPSG:4326' };
    const legacy = wms({ ...options, version: '1.1.1', format: 'image/jpeg', transparent: false });
    const params = request(legacy).searchParams;
    expect(params.has('CRS')).toBe(false);
    expect(Object.fromEntries(params)).toMatchObject({ SRS: 'EPSG:4326', STYLES: '', FORMAT: 'image/jpeg', TRANSPARENT: 'FALSE' });
    expect(box(legacy)).toEqual([-180, 0, 0, expect.closeTo(85.05112878, 7)]);
    expect(box(wms(options))).toEqual([0, -180, expect.closeTo(85.05112878, 7), 0]);
    expect(box(wms({ ...options, bboxOrder: 'xy' }))).toEqual(box(legacy));
  });

  it('builds distinct ArcGIS operations, preserving query parameters and matching tile size', () => {
    const image = request(arcgisImage({ url: '/Photo/ImageServer/?token=x', attribution: 'City', tileSize: 512, crs: 'EPSG:4326' }));
    expect(image.pathname).toBe('/Photo/ImageServer/exportImage');
    expect(Object.fromEntries(image.searchParams)).toMatchObject({
      token: 'x', size: '512,512', format: 'jpgpng', f: 'image', bboxSR: '4326', imageSR: '4326', adjustAspectRatio: 'false',
    });
    expect(image.searchParams.get('bbox')!.split(',').map(Number)).toEqual([-180, 0, 0, expect.closeTo(85.05112878, 7)]);
    const map = request(arcgisMap({ url: '/City/MapServer/export?layers=show:2&F=json', attribution: 'City' }));
    expect(map.pathname).toBe('/City/MapServer/export');
    expect(Object.fromEntries(map.searchParams)).toEqual({
      layers: 'show:2', size: '256,256', format: 'png', f: 'image', transparent: 'true', imageSR: '3857', bboxSR: '3857',
      bbox: '-20037508.342789244,0,0,20037508.342789244',
    });
  });

  it('rejects invalid service inputs before requesting a tile', () => {
    expect(() => wms({ ...service, layers: [] })).toThrow(/layer/);
    expect(() => wms({ ...service, layers: ['a,b'] })).toThrow(/layer/);
    expect(() => wms({ ...service, styles: ['only'] })).toThrow(/style/);
    expect(() => wms({ ...service, url: 'file:///wms' })).toThrow(/URL/);
    expect(() => wms({ ...service, crs: 'EPSG:99999999' })).toThrow(/CRS/);
    expect(() => resolveTileSource({ urlTemplate: '/{z}/{x}/{y}', crs: 'EPSG:4326', attribution: 'City' })).toThrow(/bbox/);
    expect(() => resolveTerrainTileSource({ ...wms({ ...service, crs: 'EPSG:4326' }), encoding: 'terrarium' })).toThrow(/3857/);
  });
});

describe('image coordinates', () => {
  it('expands manual templates and separates extent conventions in cache keys', () => {
    const base = { urlTemplate: '/image?crs={crs}&BBOX={bbox}', attribution: 'City' };
    const geographic = { ...base, crs: 'EPSG:4326' };
    expect(request(geographic).searchParams.get('crs')).toBe('EPSG:4326');
    expect(box(geographic)).toEqual([-180, 0, 0, expect.closeTo(85.05112878, 7)]);
    expect(box(base)).toEqual(box(wms(service)));
    const keys = [base, geographic, { ...geographic, bboxOrder: 'yx' as const }];
    expect(new Set(keys.map(source => tileSourceId(resolveTileSource(source)))).size).toBe(3);
  });

  it('uses the latitude of the actual vertex to crop a geographic parent in a Mercator view', () => {
    const extent = tileImageExtent(resolveTileSource(wms({ ...service, crs: 'EPSG:4326' })), tile);
    const child = { x: 1, y: 1, z: 2 };
    const frame = buildTileFrame([{ tile: child, ref: 0, extent, levels: 1 }], 'EPSG:3857', [0, 0]);
    const north = Math.atan(Math.sinh(Math.PI / 2)) * 180 / Math.PI;
    expect(frame.texCoords[0]).toBe(0.5);
    expect(frame.texCoords[1]).toBeCloseTo(1 - north / 85.05112878, 6);
    expect(frame.texCoords.slice(-2)).toEqual(new Float32Array([1, 1]));
    expect(frame.texCoords.length).toBeGreaterThan(8);
  });

  it('matches independent PROJ coordinates for a World Mercator image of Lagos', () => {
    const source = resolveTileSource(wms({ ...service, crs: 'EPSG:3395' }));
    const extent = tileImageExtent(source, { z: 17, x: 66500, y: 63177 })!;
    // gdaltransform reference from tile-geometry.test.ts.
    const expected = [294741.18106764, 716148.025347883, 295046.92918078, 716451.752437051];
    extent.bounds.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 4));
  });

  it('uses a registered SIRGAS UTM image grid, including the rotation of tile edges', () => {
    registerCrs('EPSG:31983', '+proj=utm +zone=23 +south +ellps=GRS80 +units=m +no_defs');
    const source = resolveTileSource(wms({ ...service, crs: 'EPSG:31983' }));
    // The NW corner is at the UTM zone central meridian (45 W) and the equator.
    const address = { x: 384, y: 512, z: 10 };
    const extent = tileImageExtent(source, address)!;
    const frame = buildTileFrame([{ tile: address, ref: 0, extent }], 'EPSG:3857', [0, 0]);
    const [left, bottom, right, top] = extent.bounds;
    expect(left + frame.texCoords[0] * (right - left)).toBeCloseTo(500000, 3);
    expect(top - frame.texCoords[1] * (top - bottom)).toBeCloseTo(10000000, 3);
    expect(frame.texCoords.at(-2)).toBeLessThan(1);
  });
});
