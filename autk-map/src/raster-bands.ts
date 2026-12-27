/**
 * @module RasterBands
 * Tiles of numeric bands and the style that colors them on the GPU.
 *
 * A {@link BandTileSource} supplies band values instead of an image. The tile
 * layer uploads every band of a tile, and a {@link RasterColorStyle} says which
 * one to show and how. Changing the style rewrites one small uniform buffer, so
 * switching variables or animation frames requests and uploads no tiles.
 */

import { ColorMap, ColorMapDomainStrategy, type ColorMapConfig, type ColorRGB } from '@urban-toolkit/autk-core';

import type { TileIndex } from './tile-index';
import type { TileSource } from './tile-source';

/** Band values on the pixel grid of one Web Mercator tile. */
export interface RasterTileBands {
    /** Columns, evenly spaced across the tile. */
    width: number;
    /** Rows, evenly spaced across the tile. */
    height: number;
    /** `width * height` values per band, by row from the northwest corner. NaN marks missing data. */
    bands: readonly Float32Array[];
}

/** A tile source of numeric bands, drawn with a {@link RasterColorStyle}. */
export interface BandTileSource extends Pick<TileSource, 'attribution' | 'tileSize' | 'minZoom' | 'maxZoom'> {
    /** Number of output bands in every nonempty tile, in source selection order. */
    readonly bandCount: number;
    /** Loads one tile, or `null` where the source has no data. Stop work when `signal` aborts. */
    loadBands(tile: TileIndex, signal: AbortSignal): Promise<RasterTileBands | null>;
}

/** Colors one band of a {@link BandTileSource}. Missing data is transparent. */
export interface RasterColorStyle {
    /** Zero-based index of the band to show. */
    band: number;
    /** 1 to 32 stops with increasing values. Values outside the stops take the nearest end's color. */
    stops: readonly { value: number; color: ColorRGB }[];
    /** `'linear'` (default) blends between stops; `'step'` holds each stop's color up to the next. */
    interpolation?: 'linear' | 'step';
}

/** Must match the array length in `shaders/raster-bands.frag.wgsl`. */
const MAX_STOPS = 32;

/** Size of the uniform buffer written by {@link packColorStyle}. */
export const COLOR_STYLE_BYTES = 16 + MAX_STOPS * 32;

/** Validate before converting to u32 so large indices cannot wrap to a different band. */
export function validateBand(band: number, count: number): void {
    if (!Number.isSafeInteger(band) || band < 0 || band >= count || band > 0xffffffff) {
        throw new RangeError(`Raster color style band must be a zero-based index below ${count}.`);
    }
}

/** Sample a shared continuous scale, keeping both endpoints and the diverging reference. */
export function tileColorMap(config: ColorMapConfig, band: number) {
    const scale = config.interpolator ?? config;
    if (config.domainSpec.type !== ColorMapDomainStrategy.USER || ColorMap.isCategorical(scale)) {
        throw new Error('Numeric tiles require a continuous color map with an explicit USER domain.');
    }
    const domain = ColorMap.resolveDomainFromData([], config);
    if (!domain.every(v => typeof v === 'number' && Number.isFinite(v)) || domain[0] === domain[domain.length - 1]) {
        throw new Error('Numeric tiles require a finite numeric domain with distinct endpoints.');
    }
    const values = domain as [number, number] | [number, number, number];
    const colorOf = ColorMap.getColorFunction(scale, values);
    const stops: RasterColorStyle['stops'][number][] = [];
    const steps = Math.floor((MAX_STOPS - 1) / (values.length - 1));
    for (let i = 1; i < values.length; i++) {
        const a = values[i - 1], b = values[i];
        for (let j = 0; j < steps; j++) {
            const value = a + (b - a) * j / steps;
            stops.push({ value, color: colorOf(value) });
        }
    }
    const last = values[values.length - 1];
    stops.push({ value: last, color: colorOf(last) });
    if (values[0] > last) stops.reverse();
    return { style: { band, stops }, computedDomain: domain, computedLabels: ColorMap.computeLabels(domain) };
}

/**
 * Validates a style and packs it for the band shader.
 *
 * @param style - Style to pack.
 * @returns Contents of the style uniform buffer.
 * @throws If the band, stops or interpolation are invalid.
 */
export function packColorStyle({ band, stops, interpolation = 'linear' }: RasterColorStyle): ArrayBuffer {
    validateBand(band, 2 ** 32);
    if (interpolation !== 'linear' && interpolation !== 'step') throw new Error('Raster color style interpolation must be linear or step.');
    if (!stops.length || stops.length > MAX_STOPS) throw new Error(`Raster color style needs 1 to ${MAX_STOPS} stops.`);
    const data = new ArrayBuffer(COLOR_STYLE_BYTES);
    new Uint32Array(data, 0, 3).set([band, stops.length, interpolation === 'linear' ? 1 : 0]);
    const floats = new Float32Array(data, 16);
    stops.forEach(({ value, color }, i) => {
        if (![color.r, color.g, color.b].every(channel => channel >= 0 && channel <= 255)
            || !(color.alpha >= 0 && color.alpha <= 1)) throw new Error('Raster color channels must be in [0, 255] and alpha in [0, 1].');
        floats.set([color.r / 255, color.g / 255, color.b / 255, color.alpha, value], i * 8);
        // Compared as stored, because two close values can round to the same float32.
        if (!floats.subarray(i * 8, i * 8 + 5).every(Number.isFinite) || (i > 0 && floats[i * 8 + 4]! <= floats[i * 8 - 4]!)) {
            throw new Error('Raster color stops need finite colors and increasing finite values.');
        }
    });
    return data;
}
