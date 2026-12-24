import { describe, expect, it } from 'vitest';
import { ESRI_OPEN_BASEMAP_STYLES, TILE_SOURCES, esriOpenBasemap, expandTileUrl, resolveTileSource, tileSourceId } from '../../../../src/tile-source';
import type { TileSource } from '../../../../src/tile-source';
import { TERRAIN_TILE_SOURCES } from '../../../../src/terrain-tile-source';
import { tileLonLatBounds } from '../../../../src/tile-index';
import type { TileIndex } from '../../../../src/tile-index';
import { lonLatToCrs } from '@urban-toolkit/autk-core';

const OSM: TileSource = {
  urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap contributors',
};

describe('resolveTileSource', () => {
  it('applies defaults', () => {
    expect(resolveTileSource(OSM)).toEqual({
      urlTemplate: OSM.urlTemplate,
      attribution: [{ text: '© OpenStreetMap contributors' }],
      minZoom: 0,
      maxZoom: 19,
      tileSize: 256,
      subdomains: [],
    });
  });

  it('keeps explicit options and splits a subdomain string', () => {
    const resolved = resolveTileSource({
      urlTemplate: 'https://{s}.example.org/{z}/{x}/{y}.png',
      attribution: 'x',
      minZoom: 2,
      maxZoom: 14,
      tileSize: 512,
      subdomains: 'abc',
    });
    expect(resolved).toMatchObject({ minZoom: 2, maxZoom: 14, tileSize: 512, subdomains: ['a', 'b', 'c'] });
    expect(resolveTileSource({ ...OSM, urlTemplate: 'https://{s}.e.org/{z}/{x}/{y}', subdomains: ['one', 'two'] }).subdomains)
      .toEqual(['one', 'two']);
  });

  it.each([
    ['an empty template', { ...OSM, urlTemplate: '' }, /needs a urlTemplate/],
    ['an unknown placeholder', { ...OSM, urlTemplate: 'https://e.org/{z}/{x}/{y}/{q}' }, /unknown placeholder \{q\}/],
    ['no {z}', { ...OSM, urlTemplate: 'https://e.org/{x}/{y}' }, /\{z\} and \{x\}/],
    ['no {x}', { ...OSM, urlTemplate: 'https://e.org/{z}/{y}' }, /\{z\} and \{x\}/],
    ['no {y} or {reverseY}', { ...OSM, urlTemplate: 'https://e.org/{z}/{x}' }, /\{y\} or \{reverseY\}/],
    ['both {y} and {reverseY}', { ...OSM, urlTemplate: 'https://e.org/{z}/{x}/{y}/{reverseY}' }, /both/],
    ['no attribution', { ...OSM, attribution: '' }, /attribution/],
    ['a blank attribution', { ...OSM, attribution: '   ' }, /attribution/],
    ['an empty attribution list', { ...OSM, attribution: [] }, /attribution/],
    ['an attribution entry without text', { ...OSM, attribution: [{ text: ' ', url: 'https://e.org' }] }, /attribution/],
    ['an attribution link that is not http(s)', { ...OSM, attribution: { text: 'x', url: 'javascript:alert(1)' } }, /http or https/],
    ['an attribution link that is not a URL', { ...OSM, attribution: { text: 'x', url: 'not a url' } }, /http or https/],
    ['a fractional zoom', { ...OSM, maxZoom: 3.5 }, /maxZoom must be an integer/],
    ['a negative zoom', { ...OSM, minZoom: -1 }, /minZoom must be an integer/],
    ['zoom limits out of order', { ...OSM, minZoom: 8, maxZoom: 4 }, /greater than maxZoom/],
    ['a zero tile size', { ...OSM, tileSize: 0 }, /tileSize/],
    ['{s} without subdomains', { ...OSM, urlTemplate: 'https://{s}.e.org/{z}/{x}/{y}' }, /no subdomains/],
  ] as Array<[string, TileSource, RegExp]>)('rejects %s', (_label, source, message) => {
    expect(() => resolveTileSource(source)).toThrow(message);
  });
});

describe('attribution forms', () => {
  it('accepts a string, an entry with a link, or a list of either', () => {
    expect(resolveTileSource({ ...OSM, attribution: ' © A ' }).attribution).toEqual([{ text: '© A' }]);
    expect(resolveTileSource({ ...OSM, attribution: { text: '© A', url: 'https://a.example/legal' } }).attribution)
      .toEqual([{ text: '© A', url: 'https://a.example/legal' }]);
    expect(resolveTileSource({ ...OSM, attribution: ['© A', { text: '© B', url: 'http://b.example' }] }).attribution)
      .toEqual([{ text: '© A' }, { text: '© B', url: 'http://b.example' }]);
  });

  it('gives the OpenStreetMap-based presets a link to the OSM copyright page', () => {
    for (const preset of [TILE_SOURCES.openStreetMap, TILE_SOURCES.osmLight, TILE_SOURCES.osmDark]) {
      const credits = resolveTileSource(preset).attribution;
      expect(credits.some((c) => c.text.includes('OpenStreetMap') && c.url === 'https://www.openstreetmap.org/copyright')).toBe(true);
    }
  });

  it('rejects unknown image themes', () => {
    expect(() => resolveTileSource({ ...OSM, theme: 'missing' as never })).toThrow(/theme/);
  });

  it('keeps every preset valid', () => {
    for (const preset of Object.values(TILE_SOURCES)) expect(() => resolveTileSource(preset)).not.toThrow();
  });
});

describe('expandTileUrl', () => {
  it('fills z, x and y', () => {
    expect(expandTileUrl(resolveTileSource(OSM), { z: 17, x: 66500, y: 63177 }))
      .toBe('https://tile.openstreetmap.org/17/66500/63177.png');
  });

  it('follows the order of the template (Esri puts y before x)', () => {
    expect(expandTileUrl(resolveTileSource(TILE_SOURCES.esriWorldImagery), { z: 17, x: 66500, y: 63177 }))
      .toBe('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/17/63177/66500');
  });

  it('addresses Esri World Light Gray tiles and preserves their provider credit', () => {
    const source = resolveTileSource(TILE_SOURCES.esriWorldLightGray);
    expect(source.maxZoom).toBe(16);
    expect(expandTileUrl(source, { z: 14, x: 4824, y: 6160 }))
      .toBe('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/14/6160/4824');
    expect(source.attribution[0].text).toContain('Esri, HERE, Garmin');
  });

  it('counts rows from the south for {reverseY}', () => {
    const source = resolveTileSource({ ...OSM, urlTemplate: 'https://e.org/{z}/{x}/{reverseY}.png' });
    expect(expandTileUrl(source, { z: 3, x: 2, y: 0 })).toBe('https://e.org/3/2/7.png');
    expect(expandTileUrl(source, { z: 3, x: 2, y: 7 })).toBe('https://e.org/3/2/0.png');
  });

  it('always sends a tile to the same subdomain, and spreads neighbours across them', () => {
    const source = resolveTileSource({ ...OSM, urlTemplate: 'https://{s}.example.org/{z}/{x}/{y}.png', subdomains: 'abcd' });
    const tile = { z: 10, x: 5, y: 7 };
    expect(expandTileUrl(source, tile)).toBe(expandTileUrl(source, tile));
    const hosts = new Set<string>();
    for (let x = 0; x < 4; x++) hosts.add(new URL(expandTileUrl(source, { z: 10, x, y: 0 })).host);
    expect(hosts.size).toBe(4);
  });

  it('rejects tiles outside the grid', () => {
    expect(() => expandTileUrl(resolveTileSource(OSM), { z: 2, x: 4, y: 0 })).toThrow(/Invalid tile/);
  });
});

describe('tiles named by their edges, {bbox-epsg-3857}', () => {
  const urlOf = (urlTemplate: string, tile: TileIndex, extra: Partial<TileSource> = {}) =>
    expandTileUrl(resolveTileSource({ ...OSM, ...extra, urlTemplate }), tile);
  /** West, south, east and north, as the URL writes them. */
  const edgesOf = (tile: TileIndex) => urlOf('https://e.org/{bbox-epsg-3857}', tile).split('/').pop()!.split(',');

  it('writes the west, south, east and north edges, with no tile number', () => {
    expect(urlOf('https://e.org/wms?CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256', { z: 1, x: 0, y: 0 }))
      .toBe('https://e.org/wms?CRS=EPSG:3857&BBOX=-20037508.342789244,0,0,20037508.342789244&WIDTH=256&HEIGHT=256');
  });

  it('writes the edges in EPSG:3857 meters', () => {
    const tile = { z: 17, x: 43210, y: 76543 };
    const { west, south, east, north } = tileLonLatBounds(tile);
    const expected = [...lonLatToCrs('EPSG:3857', west, south), ...lonLatToCrs('EPSG:3857', east, north)];
    edgesOf(tile).forEach((edge, i) => expect(Number(edge)).toBeCloseTo(expected[i]!, 3));
  });

  it.each([
    ['{z}/{x}/{y}', '3/2/1'],
    ['{z}/{x}/{reverseY}', '3/2/6'],
    ['{z}', '3'],
  ])('works beside %s', (numbers, filled) => {
    expect(urlOf(`https://e.org/${numbers}?bbox={bbox-epsg-3857}`, { z: 3, x: 2, y: 1 }))
      .toBe(`https://e.org/${filled}?bbox=-10018754.171394622,10018754.171394622,-5009377.085697312,15028131.257091932`);
  });

  it('works with {s}, and sends a tile to the same subdomain as its numbers do', () => {
    const subdomains = 'abc';
    expect(urlOf('https://{s}.e.org/?bbox={bbox-epsg-3857}', { z: 1, x: 1, y: 0 }, { subdomains }))
      .toBe('https://b.e.org/?bbox=0,0,20037508.342789244,20037508.342789244');
    expect(urlOf('https://{s}.e.org/{z}/{x}/{y}', { z: 1, x: 1, y: 0 }, { subdomains })).toBe('https://b.e.org/1/1/0');
  });

  it('writes the whole world at zoom 0, whatever the tile size', () => {
    for (const tileSize of [256, 512]) {
      expect(urlOf('https://e.org/{bbox-epsg-3857}', { z: 0, x: 0, y: 0 }, { tileSize }))
        .toBe('https://e.org/-20037508.342789244,-20037508.342789244,20037508.342789244,20037508.342789244');
    }
  });

  it('fills the placeholder everywhere it stands', () => {
    const box = '-20037508.342789244,0,0,20037508.342789244';
    expect(urlOf('https://e.org/{bbox-epsg-3857}?bbox={bbox-epsg-3857}', { z: 1, x: 0, y: 0 })).toBe(`https://e.org/${box}?bbox=${box}`);
  });

  it('writes an edge that tiles share with the same digits', () => {
    // Far edges worked out from the near ones, plus or minus the tile's width, would end in other digits here.
    const tile = { z: 19, x: 267612, y: 511428 };
    const [west, south, east, north] = edgesOf(tile);
    expect(edgesOf({ ...tile, x: tile.x + 1 })[0]).toBe(east);
    expect(edgesOf({ ...tile, y: tile.y + 1 })[3]).toBe(south);
    // The tile is the north-west quarter of this one.
    const [parentWest, , , parentNorth] = edgesOf({ z: 18, x: 133806, y: 255714 });
    expect([parentWest, parentNorth]).toEqual([west, north]);
  });

  it('writes plain decimals for the smallest tiles too', () => {
    const [west, south, east, north] = edgesOf({ z: 30, x: 2 ** 29, y: 2 ** 29 });
    expect([west, north]).toEqual(['0', '0']);
    expect(south).toMatch(/^-0\.03\d+$/);
    expect(east).toMatch(/^0\.03\d+$/);
  });

  it.each([
    ['neither the edges nor {x}', 'https://e.org/{z}/{y}', 'Tile source urlTemplate must contain {z} and {x}.'],
    ['neither the edges nor a row', 'https://e.org/{z}/{x}', 'Tile source urlTemplate must contain {y} or {reverseY}.'],
    ['both {y} and {reverseY} beside the edges', 'https://e.org/{y}/{reverseY}?bbox={bbox-epsg-3857}', 'Tile source urlTemplate cannot contain both {y} and {reverseY}.'],
    ['{s} without subdomains beside the edges', 'https://{s}.e.org/?bbox={bbox-epsg-3857}', 'Tile source urlTemplate uses {s} but no subdomains were given.'],
    ['another name for the edges', 'https://e.org/?bbox={bbox}', 'Tile source urlTemplate has unknown placeholder {bbox}. Supported: {z}, {x}, {y}, {reverseY}, {s}, {bbox-epsg-3857}.'],
    ['edges in degrees', 'https://e.org/?bbox={bbox-epsg-4326}', 'Tile source urlTemplate has unknown placeholder {bbox-epsg-4326}. Supported: {z}, {x}, {y}, {reverseY}, {s}, {bbox-epsg-3857}.'],
  ])('rejects %s', (_label, urlTemplate, message) => {
    // An Error, not a string, so that the whole message has to match.
    expect(() => resolveTileSource({ ...OSM, urlTemplate })).toThrow(new Error(message));
  });
});

describe('addresses of the presets', () => {
  it.each<[string, TileSource, string]>([
    ['esriWorldImagery', TILE_SOURCES.esriWorldImagery, 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/14/6160/4824'],
    ['esriWorldLightGray', TILE_SOURCES.esriWorldLightGray, 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/14/6160/4824'],
    ['openStreetMap', TILE_SOURCES.openStreetMap, 'https://tile.openstreetmap.org/14/4824/6160.png'],
    ['osmLight', TILE_SOURCES.osmLight, 'https://tile.openstreetmap.org/14/4824/6160.png'],
    ['osmDark', TILE_SOURCES.osmDark, 'https://tile.openstreetmap.org/14/4824/6160.png'],
    ['awsTerrarium', TERRAIN_TILE_SOURCES.awsTerrarium, 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/14/4824/6160.png'],
    ...ESRI_OPEN_BASEMAP_STYLES.map((style): [string, TileSource, string] => [
      `esriOpenBasemap ${style}`,
      esriOpenBasemap(style, 'test-key'),
      `https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/open/${style}/static/tile/14/6160/4824?token=test-key`,
    ]),
  ])('%s', (_name, source, address) => {
    expect(expandTileUrl(resolveTileSource(source), { z: 14, x: 4824, y: 6160 })).toBe(address);
  });
});

describe('tileSourceId', () => {
  it('separates themed textures while retaining original URL and attribution', () => {
    const normal = resolveTileSource(TILE_SOURCES.openStreetMap);
    const ids = [tileSourceId(normal)];
    for (const theme of [TILE_SOURCES.osmLight, TILE_SOURCES.osmDark]) {
      const source = resolveTileSource(theme);
      expect(source.urlTemplate).toBe(normal.urlTemplate);
      expect(source.attribution).toEqual(normal.attribution);
      ids.push(tileSourceId(source));
    }
    expect(new Set(ids).size).toBe(3);
    expect(tileSourceId(resolveTileSource({ ...OSM, theme: 'original' }))).toBe(tileSourceId(normal));
  });

  it('is shared by sources with the same template and tile size', () => {
    expect(tileSourceId(resolveTileSource(OSM))).toBe(tileSourceId(resolveTileSource({ ...OSM, attribution: 'other' })));
    expect(tileSourceId(resolveTileSource(OSM))).not.toBe(tileSourceId(resolveTileSource({ ...OSM, tileSize: 512 })));
  });
});

describe('TILE_SOURCES', () => {
  it.each(Object.entries(TILE_SOURCES))('%s is a valid source', (_name, source) => {
    expect(() => resolveTileSource(source as TileSource)).not.toThrow();
  });
});

describe('esriOpenBasemap', () => {
  it.each(ESRI_OPEN_BASEMAP_STYLES)('builds the authenticated %s preset', style => {
    const source = resolveTileSource(esriOpenBasemap(style, ' test+key&value={x} '));
    const url = new URL(expandTileUrl(source, { z: 3, x: 5, y: 2 }));
    expect(url.hostname).toBe('static-map-tiles-api.arcgis.com');
    expect(url.pathname).toBe(`/arcgis/rest/services/static-basemap-tiles-service/v1/open/${style}/static/tile/3/2/5`);
    expect([...url.searchParams]).toEqual([['token', 'test+key&value={x}']]);
    expect(source.tileSize).toBe(512);
    expect(source.maxZoom).toBe(22);
    expect(source.attribution.map(credit => credit.text).join(' ')).toContain('Map layer by Esri');
  });

  it('rejects missing credentials and unknown styles', () => {
    expect(() => esriOpenBasemap('light-gray', '  ')).toThrow(/token is required/i);
    expect(() => esriOpenBasemap('unknown' as never, 'test-key')).toThrow(/unsupported/i);
  });
});

describe('tile URL scheme and subdomain validation (R15)', () => {
  it.each([
    'javascript:alert(1)//{z}/{x}/{y}',
    'data:image/png;base64,{z}/{x}/{y}',
    'file:///tiles/{z}/{x}/{y}.png',
    '//evil.example.com/{z}/{x}/{y}.png',
  ])('rejects disallowed urlTemplate scheme %s', (urlTemplate) => {
    expect(() => resolveTileSource({ urlTemplate, attribution: 'Test' })).toThrow(/http:\/\/, https:\/\/, or a root-relative path/);
  });

  it('allows root-relative tile templates', () => {
    expect(() => resolveTileSource({ urlTemplate: '/tiles/{z}/{x}/{y}.png', attribution: 'Test' })).not.toThrow();
  });

  it.each(['a/evil', 'a@evil', 'a?q=1', 'a#frag', 'a b', ''])('rejects unsafe subdomain %j', (bad) => {
    expect(() => resolveTileSource({
      urlTemplate: 'https://{s}.tile.example.com/{z}/{x}/{y}.png',
      attribution: 'Test',
      subdomains: [bad],
    })).toThrow(/Invalid tile subdomain/);
  });
});
