import * as d3 from 'd3';
import type { FeatureCollection } from 'geojson';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import { afterEach, describe, expect, it } from 'vitest';
import { AutkPlot, PlotStyle } from '../../../../src';
import type { UnifiedPlotConfig } from '../../../../src';

const classes = ['Dry', 'V1', 'V1', 'V4'];
const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: classes.map(cls => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { cls } })),
};
const colors: Record<string, string> = { Dry: '#eeeeee', V1: '#ffffbf', V4: '#c7a0e1' };
const hex = (color: string) => d3.color(color)?.formatHex() ?? '';

function draw() {
    const host = document.body.appendChild(document.createElement('div'));
    const plot = new AutkPlot(host, {
        type: 'barchart', collection,
        attributes: { axis: ['cls', '@transform'], color: 'cls' },
        transform: { preset: 'binning-1d', options: { reducer: 'count' } },
        style: { colorMap: { type: 'categorical', colors: Object.values(colors),
            domainSpec: { type: ColorMapDomainStrategy.USER, params: Object.keys(colors) } } },
    } as UnifiedPlotConfig);
    const bar = (label: string) => Array.from(host.querySelectorAll<SVGRectElement>('rect.autkMark'))
        .find(node => d3.select<SVGRectElement, { label: string }>(node).datum().label === label)!;
    return { host, plot, bar };
}

afterEach(() => document.body.replaceChildren());

describe('Bar charts colored by their own categories', () => {
    it('colors each binned bar by its category when attributes.color names the category axis', () => {
        const { bar } = draw();
        for (const [label, color] of Object.entries(colors)) expect(hex(bar(label).style.fill)).toBe(color);
    });

    it('still shows a selection in the selection color', () => {
        const { host, plot, bar } = draw();
        plot.setSelection(plot.getFeatureIds().slice(1, 3)); // both V1 features
        const painted = Array.from(host.querySelectorAll<SVGElement>('rect')).map(node => hex(node.style.fill));
        expect(painted).toContain(hex(PlotStyle.highlight));
        expect(hex(bar('V4').style.fill)).toBe(colors.V4);
    });
});
