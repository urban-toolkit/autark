import * as d3 from 'd3';
import type { FeatureCollection } from 'geojson';
import { afterEach, expect, it, onTestFinished } from 'vitest';

import { AutkPlot, PlotStyle } from '../../../../src';

const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [0, 1, 2, 3].map((v, i) => ({
        type: 'Feature', autkId: i, geometry: { type: 'Point', coordinates: [i, i] },
        properties: { v, series: [{ timestamp: `2024-0${i + 1}`, value: v }] },
    })),
};
const hex = (color: string) => d3.color(color)?.formatHex() ?? '';

afterEach(() => document.body.replaceChildren());

it('switches between a whole bin and a proportional hover without coloring the other bin', () => {
    const div = document.body.appendChild(document.createElement('div'));
    const largeId = 2 ** 40 + 17;
    const plot = new AutkPlot(div, {
        type: 'barchart',
        collection: { ...collection, features: collection.features.map((feature, i) =>
            ({ ...feature, autkId: [largeId, 0, 70, 12][i] })).reverse() },
        attributes: { axis: ['v', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 2 } },
    });
    onTestFinished(() => plot.destroy());
    const bars = Array.from(div.querySelectorAll<SVGRectElement>('rect.autkMark'));
    const bar = bars.find(b => d3.select<SVGRectElement, { autkIds: number[] }>(b).datum().autkIds.includes(largeId))!;
    const other = bars.find(b => b !== bar)!;
    const base = hex(bar.style.fill);
    const otherFill = hex(other.style.fill);

    const hovered = plot.getFeatureIds().filter(id => id === largeId);
    plot.setHover(hovered, { whole: true });
    expect(div.querySelector('rect.autkHoverPart')).toBeNull();
    expect(hex(bar.style.fill)).toBe(hex(PlotStyle.hover));
    expect(hex(other.style.fill)).toBe(otherFill);

    plot.setHover(hovered);
    const part = div.querySelector<SVGElement>('rect.autkHoverPart')!;
    expect(hex(part.style.fill)).toBe(hex(PlotStyle.hover));
    expect(hex(bar.style.fill)).toBe(base);
    expect(part.getAttribute('transform')).toContain('scale(1, 0.5)');

    plot.instance.setHover([]);
    expect(div.querySelector('rect.autkHoverPart')).toBeNull();
    expect(hex(bar.style.fill)).toBe(base);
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
    onTestFinished(() => plot.destroy());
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
