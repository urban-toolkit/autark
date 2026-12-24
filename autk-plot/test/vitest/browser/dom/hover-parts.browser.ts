import * as d3 from 'd3';
import type { FeatureCollection } from 'geojson';
import { afterEach, expect, it } from 'vitest';

import { AutkPlot, PlotStyle } from '../../../../src';

const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [0, 1, 2, 3].map((v, i) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [i, i] },
        properties: { v, series: [{ timestamp: `2024-0${i + 1}`, value: v }] },
    })),
};
const hex = (color: string) => d3.color(color)?.formatHex() ?? '';

afterEach(() => document.body.replaceChildren());

it('shows a hovered feature as a part of its aggregated mark', () => {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const plot = new AutkPlot(div, {
        type: 'barchart', collection,
        attributes: { axis: ['v', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 2 } },
    });
    const bar = div.querySelector<SVGElement>('rect.autkMark')!;
    const base = hex(bar.style.fill);

    plot.instance.setHover([plot.getFeatureIds()[0]]);
    const part = div.querySelector<SVGElement>('rect.autkHoverPart');
    expect(part).not.toBeNull();
    expect(hex(part!.style.fill)).toBe(hex(PlotStyle.hover));
    expect(hex(bar.style.fill)).toBe(base);
    expect(part!.getAttribute('transform')).toContain('scale(1, 0.5)');

    plot.instance.setHover([]);
    expect(div.querySelector('rect.autkHoverPart')).toBeNull();
});

it('lights the whole aggregated mark when asked, and its part otherwise', () => {
    const div = document.body.appendChild(document.createElement('div'));
    const plot = new AutkPlot(div, {
        type: 'barchart', collection,
        attributes: { axis: ['v', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 2 } },
    });
    const bar = div.querySelector<SVGElement>('rect.autkMark')!;
    const base = hex(bar.style.fill);

    plot.setHover([plot.getFeatureIds()[0]], { whole: true });
    expect(div.querySelector('rect.autkHoverPart')).toBeNull();
    expect(hex(bar.style.fill)).toBe(hex(PlotStyle.hover));

    plot.setHover([plot.getFeatureIds()[0]]);
    expect(div.querySelector('rect.autkHoverPart')).not.toBeNull();
    expect(hex(bar.style.fill)).toBe(base);

    plot.setHover([], { whole: true });
    expect(hex(bar.style.fill)).toBe(base);
    expect(div.querySelector('rect.autkHoverPart')).toBeNull();
});

it('replaces and clears box plot hover dots without removing selected dots', () => {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const plot = new AutkPlot(div, {
        type: 'boxplot',
        collection: { ...collection, features: collection.features.map(feature => ({
            ...feature, properties: { ...feature.properties, district: 'A' },
        })) },
        attributes: { axis: ['district', 'v', '@transform'] },
        transform: { preset: 'box-stats' },
    });
    const dots = () => [...div.querySelectorAll('circle[data-autk-feature]')]
        .map(dot => dot.getAttribute('data-autk-feature')).sort();

    plot.instance.setSelection([plot.getFeatureIds()[0]]);
    const selected = div.querySelector('circle.autkPartial');
    expect(selected).not.toBeNull();
    plot.instance.setHover([plot.getFeatureIds()[1]]);
    expect(dots()).toEqual(['0', '1']);
    plot.instance.setHover([plot.getFeatureIds()[2]]);
    expect(dots()).toEqual(['0', '2']);
    plot.instance.setHover([]);
    expect(dots()).toEqual(['0']);
    expect(div.querySelector('circle.autkPartial')).toBe(selected);
});

it('draws and clears the hover line path on a linechart subgroup hover', () => {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const eventsCollection: FeatureCollection = {
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] },
                properties: { events: [{ date: '2025-03-01' }, { date: '2025-03-02' }, { date: '2025-03-03' }] } },
            { type: 'Feature', geometry: { type: 'Point', coordinates: [1, 1] },
                properties: { events: [{ date: '2025-03-01' }, { date: '2025-03-02' }, { date: '2025-03-03' }] } },
        ],
    };
    const plot = new AutkPlot(div, {
        type: 'linechart',
        collection: eventsCollection,
        attributes: { axis: ['events', '@transform'] },
        transform: { preset: 'binning-events', options: { timestamp: 'date', resolution: 'day', reducer: 'count' } },
    });

    plot.instance.setHover([plot.getFeatureIds()[0]]);
    const hoverPath = div.querySelector<SVGPathElement>('path.autkHoverPart');
    expect(hoverPath).not.toBeNull();
    expect(hoverPath!.getAttribute('d')).toBeTruthy();
    expect(hex(hoverPath!.style.stroke)).toBe(hex(PlotStyle.hover));
    expect(div.querySelectorAll('circle.autkHoverPart').length).toBeGreaterThan(0);

    plot.instance.setHover([]);
    expect(div.querySelector('path.autkHoverPart')).toBeNull();
    expect(div.querySelectorAll('circle.autkHoverPart')).toHaveLength(0);
    plot.destroy();
});
