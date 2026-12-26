import * as d3 from 'd3';
import type { FeatureCollection } from 'geojson';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { AutkPlot, PlotStyle } from '../../../../src';

const largeId = 2 ** 40 + 19;
const classes = [
    { cls: 'V1', autkId: largeId }, { cls: 'Dry', autkId: 51 },
    { cls: 'V1', autkId: 0 }, { cls: 'V4', autkId: 6 },
];
const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: classes.map(({ cls, autkId }) => ({ type: 'Feature', autkId, geometry: { type: 'Point', coordinates: [0, 0] }, properties: { cls } })),
};
const colors: Record<string, `#${string}`> = { Dry: '#eeeeee', V1: '#ffffbf', V4: '#c7a0e1' };
const hex = (color: string) => d3.color(color)?.formatHex() ?? '';

function draw() {
    const host = document.body.appendChild(document.createElement('div'));
    const plot = new AutkPlot(host, {
        type: 'barchart', collection,
        attributes: { axis: ['cls', '@transform'], color: 'cls' },
        transform: { preset: 'binning-1d', options: { reducer: 'count' } },
        style: { colorMap: { type: 'categorical', colors: Object.values(colors),
            domainSpec: { type: ColorMapDomainStrategy.USER, params: Object.keys(colors) } } },
    });
    onTestFinished(() => plot.destroy());
    const bar = (label: string) => Array.from(host.querySelectorAll<SVGRectElement>('rect.autkMark'))
        .find(node => d3.select<SVGRectElement, { label: string }>(node).datum().label === label)!;
    return { host, plot, bar };
}

afterEach(() => document.body.replaceChildren());

describe('Bar charts colored by their own categories', () => {
    it('colors each binned bar by its category when attributes.color names the category axis', () => {
        const { host, bar } = draw();
        expect(host.querySelector('.plot-title')?.textContent).toBe('Distribution');
        for (const [label, color] of Object.entries(colors)) expect(hex(bar(label).style.fill)).toBe(color);
    });

    it('keeps numeric color bound to the reduced value when the input has the same name', () => {
        const host = document.body.appendChild(document.createElement('div'));
        const plot = new AutkPlot(host, {
            type: 'barchart',
            collection: { type: 'FeatureCollection', features: [1, 2, 3, 9].map(value =>
                ({ type: 'Feature', geometry: null, properties: { value } })) },
            attributes: { axis: ['value', '@transform'], color: 'value' },
            transform: { preset: 'binning-1d', options: { bins: 2, reducer: 'count' } },
            style: { colorMap: { type: 'sequential', colors: ['#0000ff', '#00ff00'],
                domainSpec: { type: ColorMapDomainStrategy.USER, params: [1, 3] } } },
        });
        onTestFinished(() => plot.destroy());
        const bars = Array.from(host.querySelectorAll<SVGRectElement>('rect.autkMark'));
        expect(bars.map(b => hex(b.style.fill))).toEqual(['#00ff00', '#0000ff']);
    });

    it.each([[0], [0, largeId]].map(ids => ({ ids })))('restores the selected share after whole hover over $ids', ({ ids }) => {
        const { host, plot, bar } = draw();
        plot.updateCollection({ ...collection, features: collection.features.filter(f => f.properties?.cls !== 'Dry').reverse() });
        plot.setSelection(plot.getFeatureIds().filter(id => ids.includes(id)));
        const target = bar('V1');
        const selected = host.querySelector<SVGRectElement>('rect.autkPartial')!;
        expect(selected.getAttribute('data-autk-provenance')).toBe(target.getAttribute('data-autk-provenance'));
        expect(hex(selected.style.fill)).toBe(hex(PlotStyle.highlight));
        const height = selected.getBoundingClientRect().height;
        expect(height).toBeCloseTo(target.getBoundingClientRect().height * ids.length / 2);

        plot.setHover(plot.getFeatureIds().filter(id => id === largeId), { whole: true });
        expect(hex(target.style.fill)).toBe(hex(PlotStyle.hover));
        expect(getComputedStyle(selected).visibility).toBe('hidden');
        expect(hex(bar('V4').style.fill)).toBe(colors.V4);
        expect(plot.selection).toEqual(ids);

        plot.setHover(plot.getFeatureIds().filter(id => id === 6), { whole: true });
        expect(hex(bar('V4').style.fill)).toBe(hex(PlotStyle.hover));
        expect(getComputedStyle(selected).visibility).toBe('visible');
        plot.setHover([]);
        expect(hex(bar('V4').style.fill)).toBe(colors.V4);
        expect(hex(target.style.fill)).toBe(colors.V1);
        expect(getComputedStyle(selected).visibility).toBe('visible');
        expect(selected.getBoundingClientRect().height).toBeCloseTo(height);
        expect(plot.selection).toEqual(ids);
    });
});
