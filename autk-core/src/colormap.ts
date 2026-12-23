/**
 * @module ColorMap
 * Color-domain resolution, sampling, and legend-label utilities.
 *
 * This module centralizes the logic for turning raw numeric or categorical
 * inputs into resolved color-map domains, d3-backed interpolators, GPU-ready
 * texture data, and human-readable legend labels. It also exposes helpers for
 * converting between RGB and hex representations.
 */
import * as d3_color from 'd3-color';
import * as d3_format from 'd3-format';
import * as d3_scale from 'd3-scale';
import * as d3_scheme from 'd3-scale-chromatic';

import {
    ColorMapDomainStrategy,
    ColorMapConfig,
    CustomColorPalette,
    ColorHEX,
    ColorMapInterpolator,
    ResolvedDomain,
    ColorRGB,
    ColorTEX,
} from './types-colormap';

import type { TypedArray } from './types-buffer';
import { isNumericLike } from './utils-data';

/** Two-point numeric domain used by sequential color interpolators. */
export type SequentialDomain = [number, number];
/** Three-point numeric domain used by diverging color interpolators. */
export type DivergingDomain = [number, number, number];
/** Ordered set of category labels used by categorical color schemes. */
export type CategoricalDomain = string[];
export type ColorScale = ColorMapInterpolator | CustomColorPalette;
export type SamplingDomain = SequentialDomain | DivergingDomain | CategoricalDomain;

/** Default number of texels used to sample continuous color maps. */
export const DEFAULT_COLORMAP_RESOLUTION = 256;

/** Interpolators backed by discrete categorical color schemes. */
const CATEGORICAL_INTERPOLATORS = new Set<ColorMapInterpolator>([
    ColorMapInterpolator.CAT_ACCENT,
    ColorMapInterpolator.CAT_DARK2,
    ColorMapInterpolator.CAT_CATEGORY10,
    ColorMapInterpolator.CAT_OBSERVABLE10,
    ColorMapInterpolator.CAT_PAIRED,
    ColorMapInterpolator.CAT_PASTEL1,
    ColorMapInterpolator.CAT_PASTEL2,
    ColorMapInterpolator.CAT_SET1,
    ColorMapInterpolator.CAT_SET2,
    ColorMapInterpolator.CAT_SET3,
    ColorMapInterpolator.CAT_TABLEAU10,
]);

/** Interpolators backed by diverging continuous color scales. */
const DIVERGING_INTERPOLATORS = new Set<ColorMapInterpolator>([
    ColorMapInterpolator.DIV_BR_BG,
    ColorMapInterpolator.DIV_PR_GN,
    ColorMapInterpolator.DIV_PI_YG,
    ColorMapInterpolator.DIV_PU_OR,
    ColorMapInterpolator.DIV_RED_BLUE,
    ColorMapInterpolator.DIV_RED_GREY,
    ColorMapInterpolator.DIV_RED_YELLOW_BLUE,
    ColorMapInterpolator.DIV_RED_YELLOW_GREEN,
    ColorMapInterpolator.DIV_SPECTRAL,
]);

/**
 * Color utility for resolving domains, sampling color scales, and building
 * legend and texture representations.
 *
 * `ColorMap` decides whether a scheme should be treated as categorical,
 * sequential, or diverging; derives a compatible domain from data and
 * configuration; and exposes helpers for sampling colors or generating flat
 * RGBA textures for GPU upload.
 */
export class ColorMap {
    /**
     * Samples a color interpolator at a normalized value, returning RGBA.
     *
     * @param value - Normalized sample position in `[0, 1]`.
     * @param color - Interpolator identifier to sample.
     * @param domain - Optional explicit domain used to parameterize the scale.
     * @returns Sampled color in RGBA object form.
     * @throws Never throws.
     * @example
     * const c = ColorMap.getColor(0.5, ColorMapInterpolator.SEQ_VIRIDIS);
     * // c → { r: 33, g: 144, b: 141, alpha: 1 }
     */
    public static getColor(value: number, color: ColorScale, domain?: SamplingDomain): ColorRGB {
        const interpolator = ColorMap.buildInterpolator(color, domain);
        const { r, g, b } = d3_color.rgb(interpolator(value));
        return { r, g, b, alpha: 1 };
    }

    /**
     * Builds the color function of one scheme and domain, for coloring many
     * values. Each call returns what `getColor(value, color, domain)` returns,
     * but the d3 scale is built once, not once per value, and each color
     * string the scale gives is parsed once: a scheme gives at most a few
     * thousand distinct colors.
     *
     * @param color - Interpolator identifier to sample.
     * @param domain - Optional explicit domain used to parameterize the scale.
     * @returns Function from a value to its color in RGBA object form.
     * @throws Never throws.
     * @example
     * const colorOf = ColorMap.getColorFunction(ColorMapInterpolator.SEQ_VIRIDIS);
     * colorOf(0.5); // → { r: 33, g: 145, b: 140, alpha: 1 }
     */
    public static getColorFunction(
        color: ColorScale,
        domain?: SamplingDomain,
    ): (value: number) => ColorRGB {
        const interpolator = ColorMap.buildInterpolator(color, domain);
        const parsed = new Map<string, ColorRGB>();
        return (value: number) => {
            const css = interpolator(value);
            let rgb = parsed.get(css);
            if (rgb === undefined) {
                const { r, g, b } = d3_color.rgb(css);
                rgb = { r, g, b, alpha: 1 };
                parsed.set(css, rgb);
            }
            return { r: rgb.r, g: rgb.g, b: rgb.b, alpha: 1 };
        };
    }

    /**
     * Builds a flat RGBA texture array for GPU upload from a color scheme.
     *
     * @param color - Interpolator identifier to sample.
     * @param res - Number of texels to generate (default `256`).
     * @param domain - Optional explicit domain used to parameterize the scale.
     * @returns Flat RGBA texture values `[r, g, b, a, ...]`.
     * @throws Never throws. Non-positive `res` returns an empty array.
     * @example
     * const tex = ColorMap.getColorMap(ColorMapInterpolator.SEQ_VIRIDIS, 4);
     * // tex → [68, 1, 84, 1, 59, 82, 139, 1, 33, 144, 141, 1, 253, 231, 37, 1]
     */
    public static getColorMap(
        color: ColorScale,
        res: number = DEFAULT_COLORMAP_RESOLUTION,
        domain?: SamplingDomain,
    ): ColorTEX {
        if (res <= 0) { return []; }
        if (res === 1) {
            const { r, g, b } = d3_color.rgb(ColorMap.buildInterpolator(color, domain)(0.5));
            return [r, g, b, 1];
        }

        const interpolator = ColorMap.buildInterpolator(color, domain);
        const tex: number[] = [];
        for (let id = 0; id < res; id++) {
            const { r, g, b } = d3_color.rgb(interpolator(id / (res - 1)));
            tex.push(r, g, b, 1);
        }
        return tex;
    }

    /**
     * Builds an array of sampled RGBA color objects from a color scheme.
     *
     * @param color - Interpolator identifier to sample.
     * @param res - Number of samples to generate (default `256`).
     * @param domain - Optional explicit domain used to parameterize the scale.
     * @returns Array of sampled RGBA color objects.
     * @throws Never throws. Non-positive `res` returns an empty array.
     * @example
     * const colors = ColorMap.getColorArray(ColorMapInterpolator.CAT_SET1, 3);
     * // colors → [{ r: 228, g: 26, b: 28, alpha: 1 }, ...]
     */
    public static getColorArray(
        color: ColorScale,
        res: number = DEFAULT_COLORMAP_RESOLUTION,
        domain?: SamplingDomain,
    ): ColorRGB[] {
        if (res <= 0) { return []; }
        if (res === 1) {
            const { r, g, b } = d3_color.rgb(ColorMap.buildInterpolator(color, domain)(0.5));
            return [{ r, g, b, alpha: 1 }];
        }

        const interpolator = ColorMap.buildInterpolator(color, domain);
        const result: ColorRGB[] = [];
        for (let id = 0; id < res; id++) {
            const { r, g, b } = d3_color.rgb(interpolator(id / (res - 1)));
            result.push({ r, g, b, alpha: 1 });
        }
        return result;
    }

    /**
     * Converts an RGBA color object into a hex color string.
     *
     * @param color - RGB color to convert.
     * @returns Hexadecimal color string.
     * @throws Never throws.
     * @example
     * ColorMap.rgbToHex({ r: 255, g: 128, b: 0, alpha: 1 }); // '#ff8000'
     */
    public static rgbToHex(color: ColorRGB): ColorHEX {
        const hex = d3_color.rgb(color.r, color.g, color.b, 1).formatHex();
        return <ColorHEX>hex;
    }

    /**
     * Converts a hex color string into an RGBA color object.
     *
     * @param color - Hexadecimal color string to convert.
     * @returns RGBA color object with alpha fixed to `1`.
     * @throws Never throws.
     * @example
     * ColorMap.hexToRgb('#ff8000'); // { r: 255, g: 128, b: 0, alpha: 1 }
     */
    public static hexToRgb(color: ColorHEX): ColorRGB {
        const rgb = d3_color.rgb(color);
        return { r: rgb.r, g: rgb.g, b: rgb.b, alpha: 1.0 };
    }

    /**
     * Computes the numeric minimum and maximum of a value array.
     *
     * @param values - Numeric values to inspect.
     * @returns Two-element tuple `[min, max]`, or `[0, 0]` when the input is empty.
     * @throws Never throws. Empty input returns `[0, 0]`.
     * @example
     * ColorMap.computeMinMaxRange([3, 7, 2, 9, 4]); // [2, 9]
     */
    public static computeMinMaxRange(values: number[] | TypedArray): [number, number] {
        if (values.length === 0) return [0, 0];
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < values.length; i++) {
            const v = values[i];
            if (v < min) min = v;
            if (v > max) max = v;
        }
        return [min, max];
    }

    /**
     * Returns `true` when an interpolator uses a discrete categorical scheme.
     *
     * @param interpolator - Interpolator identifier to classify.
     * @returns `true` for categorical schemes, otherwise `false`.
     * @throws Never throws.
     * @example
     * ColorMap.isCategorical(ColorMapInterpolator.CAT_SET1);  // true
     * ColorMap.isCategorical(ColorMapInterpolator.SEQ_VIRIDIS);  // false
     */
    public static isCategorical(scale: ColorScale): boolean {
        return typeof scale === 'string' ? CATEGORICAL_INTERPOLATORS.has(scale) : scale.type === 'categorical';
    }
    
    /**
     * Returns `true` when an interpolator uses a diverging continuous scale.
     *
     * @param interpolator - Interpolator identifier to classify.
     * @returns `true` for diverging interpolators, otherwise `false`.
     * @throws Never throws.
     */
    private static isDiverging(scale: ColorScale): boolean {
        return typeof scale === 'string' ? DIVERGING_INTERPOLATORS.has(scale) : scale.type === 'diverging';
    }

    /**
     * Returns the number of colors in a categorical color scheme.
     *
     * @param interpolator - Interpolator identifier to inspect.
     * @returns Scheme size for categorical interpolators, or `null` otherwise.
     * @throws Never throws.
     * @example
     * ColorMap.getCategoricalSchemeSize(ColorMapInterpolator.CAT_SET1);  // 9
     * ColorMap.getCategoricalSchemeSize(ColorMapInterpolator.SEQ_VIRIDIS);  // null
     */
    public static getCategoricalSchemeSize(scale: ColorScale): number | null {
        if (!ColorMap.isCategorical(scale)) return null;
        return typeof scale === 'string' ? (d3_scheme[scale] as string[]).length : scale.colors.length;
    }

    /** Normalizes the domain for sampling a texture or legend. */
    public static getSamplingDomain(scale: ColorScale, domain?: ResolvedDomain): SamplingDomain | undefined {
        if (!domain?.length) return undefined;
        if (ColorMap.isCategorical(scale)) return typeof domain[0] === 'string' ? domain as CategoricalDomain : undefined;
        if (typeof scale !== 'string' && scale.type === 'diverging' && domain.length === 3 && typeof domain[0] === 'number') {
            const [low, center, high] = domain as DivergingDomain;
            return low === high ? [0.5, 0.5, 0.5] : [0, (center - low) / (high - low), 1];
        }
        return undefined;
    }

    /** Rejects malformed custom palettes before using them to style a layer. */
    public static validatePalette(palette: CustomColorPalette): void {
        const { type, colors } = palette;
        if ((type !== 'categorical' && type !== 'sequential' && type !== 'diverging')
            || !Array.isArray(colors) || !colors.every(color => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color))
            || colors.length < (type === 'categorical' ? 1 : 2)
            || (type === 'diverging' && colors.length !== 3)) {
            throw new Error('Invalid custom colormap: use hex colors and an explicit type (categorical: 1+, sequential: 2+, diverging: 3).');
        }
    }


    /**
     * Resolves a numeric domain from data and color-map configuration.
     *
     * USER domains must contain finite numbers and must match the interpolator
     * shape: sequential schemes require at least two values, while diverging
     * schemes accept either two endpoints or an explicit three-point domain.
     * Percentile resolution ignores non-finite values. When no finite values are
     * available, sequential schemes fall back to `[0, 0]` and diverging schemes
     * fall back to `[0, 0, 0]`.
     *
     * @param values - Numeric input values used to derive the domain.
     * @param config - Color-map configuration controlling the domain strategy.
     * @param interpolator - Interpolator used to decide sequential vs diverging behavior.
     * @returns Resolved sequential or diverging numeric domain.
     */
    private static resolveNumericDomainFromConfig(
        values: number[] | string[] | TypedArray,
        config: ColorMapConfig,
        interpolator: ColorScale,
    ): SequentialDomain | DivergingDomain {
        const mode = config.domainSpec.type;

        if (mode === ColorMapDomainStrategy.USER) {
            const params = config.domainSpec.params;
            if (!params.length || params.some(v => typeof v !== 'number' || !Number.isFinite(v))) {
                throw new Error('ColorMap USER domain for numeric interpolators must be number[].');
            }
            const numeric = params as number[];
            if (ColorMap.isDiverging(interpolator)) {
                if (numeric.length === 3) {
                    const [low, center, high] = numeric;
                    if (typeof interpolator !== 'string' && (center - low) * (high - center) <= 0) {
                        throw new Error('The custom diverging reference must be strictly between the domain endpoints.');
                    }
                    return [low, center, high];
                }
                if (numeric.length === 2) {
                    const center = (numeric[0] + numeric[1]) / 2;
                    return [numeric[0], center, numeric[1]];
                }
                throw new Error('Diverging USER domain must have 2 or 3 numeric values.');
            }
            if (numeric.length < 2) {
                throw new Error('Sequential USER domain must have at least 2 numeric values.');
            }
            return [numeric[0], numeric[numeric.length - 1]];
        }

        const finiteValues: number[] = [];
        for (const value of values) {
            if (isNumericLike(value)) finiteValues.push(Number(value));
        }

        if (finiteValues.length === 0) {
            return ColorMap.isDiverging(interpolator) ? [0, 0, 0] : [0, 0];
        }

        if (mode === ColorMapDomainStrategy.PERCENTILE) {
            const [lowerPercentile, upperPercentile] = config.domainSpec.params ?? [2, 98];
            const low = ColorMap.computePercentile(finiteValues, lowerPercentile / 100);
            const high = ColorMap.computePercentile(finiteValues, upperPercentile / 100);
            if (ColorMap.isDiverging(interpolator)) {
                const center = typeof interpolator === 'string'
                    ? ColorMap.computePercentile(finiteValues, 50 / 100)
                    : ColorMap.computePercentile(finiteValues, (lowerPercentile + upperPercentile) / 200);
                return [low, center, high];
            }
            return [low, high];
        }

        const [min, max] = ColorMap.computeMinMaxRange(finiteValues);
        if (ColorMap.isDiverging(interpolator)) {
            const center = (min + max) / 2;
            return [min, center, max];
        }
        return [min, max];
    }

    /**
     * Resolves a categorical domain from a color-map configuration.
     *
     * USER domains are used verbatim after string conversion. Data-derived
     * domains preserve first-seen order and remove duplicates.
     *
     * @param values - Input category values.
     * @param config - Color-map configuration controlling the domain strategy.
     * @returns Ordered categorical domain labels.
     */
    private static resolveCategoricalDomainFromConfig(
        values: number[] | string[] | TypedArray,
        config: ColorMapConfig,
    ): CategoricalDomain {
        if (config.domainSpec.type === ColorMapDomainStrategy.USER) {
            return config.domainSpec.params.map(v => String(v));
        }
        const categories = new Set<string>();
        for (const value of values) {
            if (typeof value === 'number' && !Number.isFinite(value)) continue;
            categories.add(String(value));
        }
        return [...categories];
    }

    /**
     * Derives human-readable legend labels from a domain.
     *
     * Categorical domains are returned as-is. Numeric domains are formatted
     * with a magnitude-aware d3 formatter so legend labels remain compact for
     * large values and readable for small decimals.
     *
     * @param domain Any supported color-scale domain.
     * @returns Ordered label strings suitable for a legend.
     * @throws Never throws.
     * @example
     * ColorMap.computeLabels([0, 500000, 1000000]); // ['0', '500,000', '1M']
     * ColorMap.computeLabels(['low', 'mid', 'high']); // ['low', 'mid', 'high']
     */
    public static computeLabels(
        domain: ResolvedDomain,
    ): string[] {
        if (typeof domain[0] === 'string') return domain as string[];

        const numeric = domain as number[];
        const maxAbs = numeric.reduce((acc, v) => Math.max(acc, Math.abs(v)), 0);
        const formatter = maxAbs >= 1_000_000
            ? d3_format.format('.3s')
            : maxAbs >= 1
                ? d3_format.format(',.2f')
                : d3_format.format('.3~g');

        return numeric.map(v => formatter(v));
    }

    /**
     * Resolves a color domain from data and configuration.
     *
     * The method infers categorical handling when the selected interpolator is
     * categorical, when a USER domain contains string values, or when the input
     * array contains non-numeric strings. Numeric-looking strings in normal
     * arrays are still treated as numeric values. Unsupported domain shapes are
     * not coerced beyond this inference.
     *
     * @param values - Source values used to derive the domain.
     * @param config - Color-map configuration controlling the resolution mode.
     * @returns Resolved categorical or numeric domain.
     * @throws {Error} When USER domain has invalid shape for the selected
     * interpolator (e.g. non-numeric values for a sequential interpolator).
     * @example
     * const domain = ColorMap.resolveDomainFromData(
     *   [10, 50, 30, 80, 20],
     *   { interpolator: ColorMapInterpolator.SEQ_VIRIDIS, domainSpec: { type: ColorMapDomainStrategy.MIN_MAX } }
     * );
     * // domain → [10, 80]
     */
    public static resolveDomainFromData(
        values: number[] | string[] | TypedArray,
        config: ColorMapConfig,
    ): ResolvedDomain {
        const scale = config.interpolator ?? config;
        const isCategorical = ColorMap.isCategorical(scale)
            || (typeof scale === 'string' && (
                (config.domainSpec.type === ColorMapDomainStrategy.USER && config.domainSpec.params.some(v => typeof v === 'string'))
                || (!ArrayBuffer.isView(values) && (values as Array<number | string>).some(v => typeof v === 'string' && isNaN(Number(v))))
            ));

        if (isCategorical) {
            return ColorMap.resolveCategoricalDomainFromConfig(values, config);
        } else {
            return ColorMap.resolveNumericDomainFromConfig(values, config, scale);
        }
    }

    /**
     * Builds a d3-compatible interpolator function for the requested color scheme.
     *
     * Categorical schemes map values by index into the underlying d3 scheme.
     * When no domain is provided, the full categorical scheme length is used.
     * Diverging scales default to `[0, 0.5, 1]` and sequential scales default to
     * `[0, 1]`.
     *
     * @param color - Interpolator identifier to build.
     * @param domain - Optional explicit domain used to parameterize the scale.
     * @returns Function that maps normalized scalar values to CSS color strings.
     */
    private static buildInterpolator(
        color: ColorScale,
        domain?: SamplingDomain,
    ): (t: number) => string {
        if (typeof color !== 'string') ColorMap.validatePalette(color);
        if (ColorMap.isCategorical(color)) {
            const scheme = typeof color === 'string' ? d3_scheme[color] as string[] : color.colors;
            const n = domain?.length || scheme.length;
            return (t: number) => scheme[Math.max(0, Math.min(Math.round(t * (n - 1)), scheme.length - 1))];
        }
        if (typeof color !== 'string') {
            if (color.type === 'diverging') {
                const [low, center, high] = (domain as DivergingDomain | undefined) ?? [0, 0.5, 1];
                if (low === high) return () => color.colors[1];
                return d3_scale.scaleLinear<string>().domain([low, center, high]).range([...color.colors]).clamp(true);
            }
            const [low, high] = (domain as SequentialDomain | undefined) ?? [0, 1];
            if (low === high) return () => color.colors[0];
            return d3_scale.scaleLinear<string>()
                .domain(color.colors.map((_, i) => low + (high - low) * i / (color.colors.length - 1)))
                .range([...color.colors]).clamp(true);
        }

        if (ColorMap.isDiverging(color)) {
            return d3_scale.scaleDiverging(d3_scheme[color] as (t: number) => string)
                .domain((domain as DivergingDomain) ?? [0, 0.5, 1]);
        }

        return d3_scale.scaleSequential(d3_scheme[color] as (t: number) => string)
            .domain((domain as SequentialDomain) ?? [0, 1]);
    }

    /**
     * Computes a percentile value from a numeric array.
     *
     * @param values - Numeric values to sample.
     * @param p - Percentile in normalized `[0, 1]` form.
     * @returns Interpolated percentile value, or `0` for empty input.
     */
    private static computePercentile(values: number[] | TypedArray, p: number): number {
        if (values.length === 0) return 0;
        const sorted = (ArrayBuffer.isView(values) ? new Float32Array(values) : [...values]).sort((a, b) => a - b);
        const idx = p * (sorted.length - 1);
        const lo = Math.floor(idx);
        const hi = Math.ceil(idx);
        return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
    }
}
