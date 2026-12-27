/**
 * @module CogTileSource
 * Reads tiles of band values from a Cloud Optimized GeoTIFF.
 *
 * The file needs no tile server: each tile reads the matching window of the
 * coarsest overview that is still sharp enough, by HTTP range requests, and
 * takes the nearest pixel for each tile pixel, reprojecting when the file is
 * not in Web Mercator. `geotiff` is imported when the first file is opened.
 */

import { WEB_MERCATOR_EXTENT, clampLatitude, createCoordinateTransform, isSupportedCrs, lonLatToCrs, reprojectBounds } from '@urban-toolkit/autk-core';
import type { GeoTIFFImage, TypedArray } from 'geotiff';

import type { BandTileSource, RasterTileBands } from './raster-bands';
import { MAX_TILE_ZOOM, tileMercatorBounds } from './tile-index';

const WEB_MERCATOR = 'EPSG:3857';

/** Options for {@link createCogTileSource}. */
export interface CogTileSourceOptions extends Omit<BandTileSource, 'loadBands' | 'bandCount'> {
    /** URL of the GeoTIFF. Its server must support range requests and, across origins, CORS. */
    url: string;
    /** Zero-based bands to read, in output order. Every tile holds all of them. Defaults to all bands. */
    bands?: readonly number[];
    /** Overrides the file's CRS. Codes Proj4js lacks need autk-core's `registerCrs` first. */
    crs?: string;
}

/** A {@link BandTileSource} that also reads single points. */
export interface CogTileSource extends BandTileSource {
    /**
     * Reads the full-resolution pixel at a point, without a map.
     *
     * @returns One stored value per band, `null` for missing data; or `null` outside the file.
     */
    identify(longitude: number, latitude: number, signal?: AbortSignal): Promise<(number | null)[] | null>;
}

/**
 * Opens a Cloud Optimized GeoTIFF for `AutkMap.loadTiles`.
 *
 * Values are the stored ones: GDAL scale and offset are not applied. The zoom
 * limits default to the range the file's resolutions cover, so a tile
 * never reads much more of the file than it shows.
 *
 * @param options - File, bands and common tile source options.
 * @returns The source, once the file's header has been read.
 * @throws If the file cannot be read, is not a north-up grid in a supported CRS, or lacks a requested band.
 * @example
 * const source = await createCogTileSource({ url: '/data/flood.tif', attribution: 'Flood model' });
 * map.loadTiles('flood', { source, colorStyle: { band: 0, stops: [
 *     { value: 0, color: { r: 198, g: 227, b: 247, alpha: 1 } },
 *     { value: 4, color: { r: 11, g: 37, b: 96, alpha: 1 } },
 * ] } });
 */
export async function createCogTileSource({ url, bands, crs: declaredCrs, ...options }: CogTileSourceOptions): Promise<CogTileSource> {
    const size = options.tileSize ?? 256;
    if (!Number.isSafeInteger(size) || size <= 0) throw new Error('COG tileSize must be a positive integer.');
    const selected = bands?.slice();
    const { fromUrl } = await import('geotiff');
    const tiff = await fromUrl(url);
    const base = await tiff.getImage();
    const [baseWidth, baseHeight] = [base.getWidth(), base.getHeight()];
    const samples = selected ?? Array.from({ length: base.getSamplesPerPixel() }, (_, i) => i);
    if (!samples.length || samples.some(band => !Number.isInteger(band) || band < 0 || band >= base.getSamplesPerPixel())) {
        throw new Error('COG bands must be zero-based indices of bands in the file.');
    }

    const keys = base.getGeoKeys();
    const code = keys?.ProjectedCSTypeGeoKey ?? keys?.GeographicTypeGeoKey;
    const crs = declaredCrs ?? `EPSG:${code}`;
    if (!isSupportedCrs(crs)) throw new Error(`Unsupported COG CRS ${crs}. Register it with registerCrs() or pass crs.`);
    const matrix = base.fileDirectory.getValue('ModelTransformation');
    const [pixelX, pixelY] = base.getResolution();
    if (matrix?.[1] || matrix?.[4] || !(pixelX! > 0 && pixelY! < 0)) throw new Error('A COG tile source needs a north-up grid.');
    // PixelIsPoint places the origin at the first pixel's center rather than its corner.
    const shift = keys?.GTRasterTypeGeoKey === 2 ? 0.5 : 0;
    const west = base.getOrigin()[0]! - shift * pixelX!;
    const north = base.getOrigin()[1]! - shift * pixelY!;
    const extentX = baseWidth * pixelX!;
    const extentY = -baseHeight * pixelY!;

    // Finest first. Skips masks, which are reduced images too.
    const levels: GeoTIFFImage[] = [base];
    for (let i = 1; i < await tiff.getImageCount(); i++) {
        const image = await tiff.getImage(i);
        const kind = image.fileDirectory.getValue('NewSubfileType') ?? 0;
        if ((kind & 1) && !(kind & 4) && image.getSamplesPerPixel() === base.getSamplesPerPixel()) levels.push(image);
    }
    levels.sort((a, b) => b.getWidth() - a.getWidth());

    const geographic = crs === 'EPSG:4326';
    const south = north - extentY;
    const footprint = reprojectBounds(
        [west, geographic ? clampLatitude(south) : south, west + extentX, geographic ? clampLatitude(north) : north], crs, WEB_MERCATOR);
    const fromMercator = crs === WEB_MERCATOR ? null : createCoordinateTransform(WEB_MERCATOR, crs);
    // The margin keeps rounding from adding a zoom to a file aligned with the tile grid.
    const zoomFor = (metresPerPixel: number) =>
        Math.min(MAX_TILE_ZOOM, Math.max(0, Math.ceil(Math.log2(2 * WEB_MERCATOR_EXTENT / size / metresPerPixel) - 0.01)));
    const finest = (footprint[2] - footprint[0]) / baseWidth;
    const maxZoom = options.maxZoom ?? zoomFor(finest);
    // Limit the default read window for wide band sets. Each additional zoom out quadruples its area.
    const tileBytes = size * size * samples.length * Float32Array.BYTES_PER_ELEMENT;
    const extraLevels = Math.max(0, Math.min(2, Math.floor(Math.log2(32 * 1024 * 1024 / tileBytes) / 2)));
    const coarsest = zoomFor(finest * baseWidth / levels[levels.length - 1]!.getWidth());
    const minZoom = options.minZoom ?? Math.min(maxZoom, Math.max(0, coarsest - extraLevels));

    const noData = base.getGDALNoData();
    const read = async (image: GeoTIFFImage, window: number[], signal?: AbortSignal): Promise<TypedArray[]> => {
        signal?.throwIfAborted();
        const values = await image.readRasters({ window, samples, interleave: false, signal });
        signal?.throwIfAborted();
        return values;
    };
    /** The value at an index, or NaN where data is missing. */
    const valueAt = (values: TypedArray, i: number): number => {
        const missing = noData !== null && values instanceof Float32Array ? Math.fround(noData) : noData;
        return values[i] === missing || !Number.isFinite(values[i]) ? NaN : values[i]!;
    };

    return {
        ...options, minZoom, maxZoom, tileSize: size, bandCount: samples.length,

        async loadBands(tile, signal): Promise<RasterTileBands | null> {
            signal.throwIfAborted();
            const { minX, maxX, maxY } = tileMercatorBounds(tile);
            const step = (maxX - minX) / size;
            // Tile pixels whose centers lie in the file.
            const left = Math.max(0, Math.ceil((footprint[0] - minX) / step - 0.5));
            const right = Math.min(size, Math.ceil((footprint[2] - minX) / step - 0.5));
            const top = Math.max(0, Math.ceil((maxY - footprint[3]) / step - 0.5));
            const bottom = Math.min(size, Math.ceil((maxY - footprint[1]) / step - 0.5));
            const columns = right - left;
            const rows = bottom - top;
            if (columns <= 0 || rows <= 0) return null;

            // Where each of those pixels falls in the file, from 0 to 1.
            const u = new Float64Array(columns * rows);
            const v = new Float64Array(columns * rows);
            let [u0, v0, u1, v1] = [1, 1, 0, 0];
            for (let i = 0; i < u.length; i++) {
                const position = [minX + (left + i % columns + 0.5) * step, maxY - (top + Math.floor(i / columns) + 0.5) * step];
                const [x, y] = fromMercator ? fromMercator(position) : position;
                u[i] = (x! - west) / extentX;
                v[i] = (north - y!) / extentY;
                u0 = Math.min(u0, u[i]!);
                u1 = Math.max(u1, u[i]!);
                v0 = Math.min(v0, v[i]!);
                v1 = Math.max(v1, v[i]!);
            }
            [u0, v0] = [Math.max(0, u0), Math.max(0, v0)];
            if (u0 >= 1 || v0 >= 1 || u1 < 0 || v1 < 0) return null;

            // The coarsest level with at least one pixel per tile pixel; the margin absorbs rounding.
            const reduction = 1.01 * Math.max(1, Math.min(
                (u1 - u0) * baseWidth / Math.max(1, columns - 1), (v1 - v0) * baseHeight / Math.max(1, rows - 1)));
            let image = base;
            for (const level of levels) if (baseWidth / level.getWidth() <= reduction) image = level;
            const [width, height] = [image.getWidth(), image.getHeight()];
            const x0 = Math.floor(u0 * width);
            const y0 = Math.floor(v0 * height);
            const x1 = Math.min(width, Math.floor(u1 * width) + 1);
            const y1 = Math.min(height, Math.floor(v1 * height) + 1);
            const values = await read(image, [x0, y0, x1, y1], signal);

            const output = samples.map(() => new Float32Array(size * size).fill(NaN));
            for (let i = 0; i < u.length; i++) {
                if (!(u[i]! >= 0 && u[i]! < 1 && v[i]! >= 0 && v[i]! < 1)) continue;
                const from = (Math.floor(v[i]! * height) - y0) * (x1 - x0) + Math.floor(u[i]! * width) - x0;
                const to = (top + Math.floor(i / columns)) * size + left + i % columns;
                output.forEach((band, b) => { band[to] = valueAt(values[b]!, from); });
            }
            return { width: size, height: size, bands: output };
        },

        async identify(longitude, latitude, signal) {
            signal?.throwIfAborted();
            const [x, y] = lonLatToCrs(crs, longitude, latitude);
            const column = Math.floor((x - west) / pixelX!);
            const row = Math.floor((y - north) / pixelY!);
            if (!(column >= 0 && column < baseWidth && row >= 0 && row < baseHeight)) return null;
            const values = await read(base, [column, row, column + 1, row + 1], signal);
            return values.map(band => {
                const value = valueAt(band, 0);
                return Number.isFinite(value) ? value : null;
            });
        },
    };
}
