import { writeArrayBuffer } from 'geotiff';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import type { LoadGeoTiffParams } from '../../../../src/use-cases/load-geotiff/interfaces';
import { describe, expect, it, vi } from 'vitest';
import { useDatabase } from '../../../fixtures/database';

const db = useDatabase();
let serial = 0;

/** A 2x2 GeoTIFF whose extent is x 10 to 12, y 20 to 22, away from the origin. */
function geotiff() {
  return writeArrayBuffer(new Float32Array([1, 2, 3, 4]), { width: 2, height: 2,
    BitsPerSample: [32], SampleFormat: [3], SamplesPerPixel: 1, GeographicTypeGeoKey: 4326,
    ModelTiepoint: [0, 0, 0, 10, 22, 0], ModelPixelScale: [1, 1, 0] });
}

async function workspace() {
  await db.setWorkspace(`geotiff_layer_${++serial}`, { crs: 'EPSG:4326', precisionGrid: 1e-10 });
}

describe('getLayer on a GeoTIFF table', () => {
  it('returns the raster with its own extent when the workspace has no bounding box yet', async () => {
    await workspace();
    await db.loadGeoTiff({ geotiffArrayBuffer: geotiff(), outputTableName: 'image' });
    const raster = await db.getLayer('image');
    expect(raster.bbox).toEqual([10, 20, 12, 22]);
    expect(raster.features).toHaveLength(1);
    expect(raster.features[0].geometry).toBeNull();
    expect(raster.features[0].properties?.rasterResX).toBe(2);
  });

  it('keeps the raster extent instead of the workspace bounding box', async () => {
    await workspace();
    await db.loadGeojson({ outputTableName: 'points', sourceCrs: 'EPSG:4326', geojsonObject: {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }],
    } });
    await db.loadGeoTiff({ geotiffArrayBuffer: geotiff(), outputTableName: 'image' });
    expect((await db.getLayer('image')).bbox).toEqual([10, 20, 12, 22]);
  });
});

describe('categorical RGB import', () => {
  const palette = {
    type: 'categorical',
    domainSpec: { type: ColorMapDomainStrategy.USER, params: ['Water', 'Forest'] },
    colors: ['#0000ff', '#00ff00'],
  } satisfies NonNullable<LoadGeoTiffParams['categoricalRgb']>;
  const rgb = () => writeArrayBuffer(new Uint8Array([0, 0, 255, 255, 0, 0, 0, 255, 0, 0, 0, 255]), {
    width: 2, height: 2, BitsPerSample: [8, 8, 8], SamplesPerPixel: 3, PhotometricInterpretation: 2,
    GeographicTypeGeoKey: 4326, ModelTiepoint: [0, 0, 0, 10, 22, 0], ModelPixelScale: [1, 1, 0],
  });

  it('exposes one class band, preserves its category names and bounds, and warns about unmatched pixels', async () => {
    await workspace();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const input = { geotiffArrayBuffer: rgb(), outputTableName: 'classes', categoricalRgb: palette };
    await db.loadGeoTiff(input);
    const result = await db.getRaster('classes');
    const props = result.features[0].properties!;
    expect(result.bbox).toEqual([10, 20, 12, 22]);
    expect(props.bands).toEqual([{ id: 'band_1', label: 'band_1', categories: ['Water', 'Forest'] }]);
    expect([...props.band_1]).toEqual([1, 0, 0, NaN]);
    expect(props.band_2).toBeUndefined();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('1 unmatched RGB pixel'));
  });

  it('uses nearest-neighbor for categorical downsizing', async () => {
    await workspace();
    const input = { geotiffArrayBuffer: rgb(), outputTableName: 'classes', categoricalRgb: palette, maxRasterCells: 1 };
    await db.loadGeoTiff(input);
    const props = (await db.getRaster('classes')).features[0].properties!;
    expect(props.rasterResX).toBe(1);
    expect([...props.band_1]).toEqual([0]);
  });

  it('rejects ambiguous palettes and imports with no matching pixels', async () => {
    await workspace();
    const input = { geotiffArrayBuffer: rgb(), outputTableName: 'classes' };
    await expect(db.loadGeoTiff({ ...input, categoricalRgb: { ...palette, colors: ['#00f', '#0000ff'] } }))
      .rejects.toThrow(/distinct source colors/);
    await expect(db.loadGeoTiff({ ...input, categoricalRgb: { ...palette, colors: ['#fff', '#000'] } }))
      .rejects.toThrow(/No pixels matched/);
  });
});

describe('loadGeoTiff resampling', () => {
  it('warns when the image has more pixels than the cell limit', async () => {
    await workspace();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await db.loadGeoTiff({ geotiffArrayBuffer: geotiff(), outputTableName: 'image', maxRasterCells: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/'image' has 2x2 pixels.*resampled to 1x1.*maxRasterCells/));
  });

  it('stays quiet when the image fits', async () => {
    await workspace();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await db.loadGeoTiff({ geotiffArrayBuffer: geotiff(), outputTableName: 'image' });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('compact raster metadata', () => {
  it('projects the raster extent into Web Mercator while preserving the source samples', async () => {
    await db.setWorkspace('projected_raster', { crs: 'EPSG:3857', precisionGrid: 0.01 });
    await db.loadGeoTiff({ geotiffArrayBuffer: geotiff(), outputTableName: 'image', sourceCrs: 'EPSG:4326' });
    const raster = await db.getRaster('image');
    // Spherical Mercator equations, evaluated independently of the DB and Core transforms.
    const radians = Math.PI / 180;
    const x = (lon: number) => 6378137 * lon * radians;
    const y = (lat: number) => 6378137 * Math.asinh(Math.tan(lat * radians));
    const bounds = [x(10), y(20), x(12), y(22)];
    bounds.forEach((value, i) => expect(raster.bbox![i]).toBeCloseTo(value, 3));
    // North-up TIFF rows are stored south to north in a compact raster.
    expect(Array.from(raster.features[0].properties!.band_1)).toEqual([3, 4, 1, 2]);
    expect(db.getRastersMetadata().map(table => table.name)).toEqual(['image']);
    expect(db.getLayersMetadata()).toEqual([]);
    await db.setWorkspace('other_workspace');
    expect(db.getRastersMetadata()).toEqual([]);
    await db.setWorkspace('projected_raster');
    expect(await db.getRaster('image')).toEqual(raster);
    await db.removeLayer('image');
    expect(db.getRastersMetadata()).toEqual([]);
    await expect(db.getRaster('image')).rejects.toThrow(/compact raster/);
  });

  it('keeps the previous payload and metadata when a replacement download fails', async () => {
    await workspace();
    await db.loadGeoTiff({ geotiffArrayBuffer: geotiff(), outputTableName: 'image' });
    const original = await db.getRaster('image');
    const metadata = structuredClone(db.getRastersMetadata());
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));
    await expect(db.loadGeoTiff({ geotiffFileUrl: '/missing.tif', outputTableName: 'image' }))
      .rejects.toThrow(/404/);
    expect(db.getRastersMetadata()).toEqual(metadata);
    expect(await db.getRaster('image')).toEqual(original);
  });
});
