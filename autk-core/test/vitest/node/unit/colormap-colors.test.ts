import { describe, expect, it } from 'vitest';

import { ColorMap, ColorMapDomainStrategy, ColorMapInterpolator } from '../../../../src';
import type { ColorHEX } from '../../../../src';

const PALETTE: ColorHEX[] = ['#ff0000', '#00ff00', '#0000ff'];
const categorical = { type: 'categorical', colors: PALETTE } as const;
const hexOf = (color: { r: number; g: number; b: number }) => ColorMap.rgbToHex({ ...color, alpha: 1 });

describe('categorical colors given explicitly', () => {
    const domain = ['a', 'b', 'c'];

    it('samples the given colors, in domain order, instead of the scheme', () => {
        const colors = ColorMap.getColorArray(categorical, 3, domain).map(hexOf);
        expect(colors).toEqual(PALETTE);
    });

    it('lays the colors out in a GPU texture', () => {
        const texture = ColorMap.getColorMap(categorical, 256, domain);
        expect(texture.slice(0, 4)).toEqual([255, 0, 0, 1]);
        expect(texture.slice(255 * 4, 255 * 4 + 4)).toEqual([0, 0, 255, 1]);
    });

    it('gives a category past the last color the last color', () => {
        const colorOf = ColorMap.getColorFunction(categorical, ['a', 'b', 'c', 'd', 'e']);
        expect(hexOf(colorOf(1))).toBe('#0000ff');
    });

    it('reports the number of given colors as the scheme size', () => {
        expect(ColorMap.getCategoricalSchemeSize(categorical)).toBe(3);
        expect(ColorMap.getCategoricalSchemeSize(ColorMapInterpolator.CAT_TABLEAU10)).toBe(10);
    });

    it('keeps the named scheme when no colors are given', () => {
        expect(ColorMap.getColorArray(ColorMapInterpolator.CAT_TABLEAU10, 3, domain).map(hexOf)).not.toEqual(PALETTE);
    });

    it('accepts a custom categorical palette without a named interpolator', () => {
        expect(ColorMap.resolveDomainFromData([20, 10, 20], { ...categorical, domainSpec: { type: ColorMapDomainStrategy.MIN_MAX } }))
            .toEqual(['20', '10']);
    });

    it('interpolates sequential stops across a fixed domain', () => {
        const palette = { type: 'sequential', colors: PALETTE } as const;
        const colorOf = ColorMap.getColorFunction(palette, [0, 100]);
        expect([-10, 25, 50, 100, 110].map(value => hexOf(colorOf(value))))
            .toEqual(['#ff0000', '#808000', '#00ff00', '#0000ff', '#0000ff']);
    });

    it('samples the same asymmetric diverging ramp for values and display', () => {
        const palette = { type: 'diverging', colors: PALETTE } as const;
        const domain: [-10, 0, 40] = [-10, 0, 40];
        const colorOf = ColorMap.getColorFunction(palette, domain);
        expect([-10, 0, 40].map(value => hexOf(colorOf(value)))).toEqual(PALETTE);
        const displayDomain = ColorMap.getSamplingDomain(palette, domain);
        expect(ColorMap.getColorArray(palette, 6, displayDomain)[1]).toEqual(colorOf(0));
        expect(ColorMap.getColorMap(palette, 6, displayDomain).slice(4, 8)).toEqual([0, 255, 0, 1]);
    });
});

describe('numeric color domains', () => {
    const interpolator = ColorMapInterpolator.SEQ_VIRIDIS;
    const domainSpec = { type: ColorMapDomainStrategy.MIN_MAX } as const;

    it('derives the same numeric bounds for numbers and numeric strings', () => {
        expect(ColorMap.resolveDomainFromData(['10', ' 2 ', '-3'], { interpolator, domainSpec })).toEqual([-3, 10]);
        expect(ColorMap.resolveDomainFromData(['10', ' ', '2'], { interpolator, domainSpec })).toEqual([2, 10]);
        expect(ColorMap.resolveDomainFromData(['A', '2', 'A'], { interpolator, domainSpec })).toEqual(['A', '2']);
        expect(ColorMap.resolveDomainFromData([10, 2, -3, NaN, Infinity], { interpolator, domainSpec })).toEqual([-3, 10]);
        expect(ColorMap.resolveDomainFromData([NaN], { interpolator, domainSpec })).toEqual([0, 0]);
    });

    it('interpolates percentiles around the median without sorting the input in place', () => {
        const values = new Float32Array([40, 0, 10, 20]);
        const domain = ColorMap.resolveDomainFromData(values, {
            interpolator: ColorMapInterpolator.DIV_RED_BLUE,
            domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [25, 75] },
        });
        expect(domain).toEqual([7.5, 15, 25]);
        expect([...values]).toEqual([40, 0, 10, 20]);
    });

    it('honors explicit diverging centers and rejects a center outside custom stops', () => {
        const palette = { type: 'diverging', colors: PALETTE } as const;
        const type = ColorMapDomainStrategy.USER;
        expect(ColorMap.resolveDomainFromData([], { ...palette, domainSpec: { type, params: [-4, 0, 10] } }))
            .toEqual([-4, 0, 10]);
        expect(() => ColorMap.resolveDomainFromData([], { ...palette, domainSpec: { type, params: [-4, 12, 10] } }))
            .toThrow(/strictly between/);
    });

    it('preserves category labels and formats small and large numeric labels', () => {
        expect(ColorMap.computeLabels(['low', 'high'])).toEqual(['low', 'high']);
        expect(ColorMap.computeLabels([0.0025, 0.75])).toEqual(['0.0025', '0.75']);
        expect(ColorMap.computeLabels([1, 1000])).toEqual(['1.00', '1,000.00']);
    });
});

it('samples custom stops as byte RGB with normalized opacity', () => {
    const palette = { type: 'sequential', colors: PALETTE } as const;
    expect(ColorMap.getColor(50, palette, [0, 100])).toEqual({ r: 0, g: 255, b: 0, alpha: 1 });
    expect(ColorMap.hexToRgb('#ff8000')).toEqual({ r: 255, g: 128, b: 0, alpha: 1 });
});
