import * as d3 from 'd3';
import type { FeatureCollection } from 'geojson';
import { afterEach, expect, it } from 'vitest';

import { AutkPlot, PlotEvent } from '../../../../src';

afterEach(() => document.body.replaceChildren());

function makeDiv(width = 480): HTMLDivElement {
    const div = document.createElement('div');
    div.style.width = `${width}px`;
    document.body.appendChild(div);
    return div;
}

const scatterData: FeatureCollection = {
    type: 'FeatureCollection',
    features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties: { x: 1, y: 10 } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [1, 1] }, properties: { x: 2, y: 20 } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [2, 2] }, properties: { x: 3, y: 30 } },
    ],
};

it('rolls back updateCollection() on invalid data and preserves old marks, selection, and drawability (R7)', () => {
    const div = makeDiv();
    const plot = new AutkPlot(div, {
        type: 'scatterplot',
        collection: scatterData,
        attributes: { axis: ['x', 'y'] },
        events: [PlotEvent.CLICK],
    });
    plot.setSelection([plot.getFeatureIds()[0]]);
    expect(plot.instance.selection).toEqual([0]);
    expect(div.querySelectorAll('circle.autkMark')).toHaveLength(3);

    const invalid: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: null, properties: { y: 99 } }],
    };
    expect(() => plot.updateCollection(invalid)).toThrow(/x/);
    expect(plot.instance.selection).toEqual([0]);
    expect(div.querySelectorAll('circle.autkMark')).toHaveLength(3);

    // Subsequent draw() continues to work cleanly.
    expect(() => plot.draw()).not.toThrow();
    expect(div.querySelectorAll('circle.autkMark')).toHaveLength(3);
    plot.destroy();
});

it('clears stale hover state across valid updateCollection() calls (R7)', () => {
    const div = makeDiv();
    const plot = new AutkPlot(div, {
        type: 'scatterplot',
        collection: scatterData,
        attributes: { axis: ['x', 'y'] },
        events: [PlotEvent.HOVER],
    });
    plot.setHover([plot.getFeatureIds()[0]]);
    const hoveredFill = div.querySelector<SVGElement>('circle.autkMark')!.style.fill;
    expect(hoveredFill).toBe('rgb(244, 162, 97)');

    const replacement: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', geometry: null, properties: { x: 10, y: 100 } },
            { type: 'Feature', geometry: null, properties: { x: 20, y: 200 } },
        ],
    };
    plot.updateCollection(replacement);
    const firstMark = div.querySelector<SVGElement>('circle.autkMark')!;
    expect(firstMark.style.fill).not.toBe('rgb(244, 162, 97)');
    plot.destroy();
});

it('detaches host-element hover listeners on destroy() (R7)', () => {
    const div = makeDiv();
    const plot = new AutkPlot(div, {
        type: 'scatterplot',
        collection: scatterData,
        attributes: { axis: ['x', 'y'] },
        events: [PlotEvent.HOVER],
    });
    expect(d3.select(div).on('pointerleave.autkHoverClear')).toBeTypeOf('function');
    expect(d3.select(div).on('pointercancel.autkHoverClear')).toBeTypeOf('function');

    plot.destroy();
    expect(d3.select(div).on('pointerleave.autkHoverClear')).toBeUndefined();
    expect(d3.select(div).on('pointercancel.autkHoverClear')).toBeUndefined();
    expect(div.children.length).toBe(0);
});

it('renders linechart with NaN rows, empty scatterplot, and negative barchart cleanly (R7)', () => {
    const lineDiv = makeDiv();
    const linePlot = new AutkPlot(lineDiv, {
        type: 'linechart',
        collection: {
            type: 'FeatureCollection',
            features: [
                {
                    type: 'Feature',
                    geometry: null,
                    properties: {
                        monthly: [
                            { timestamp: '2025-01', value: 10 },
                            { timestamp: '2025-02', value: NaN },
                            { timestamp: '2025-03', value: 30 },
                        ],
                    },
                },
            ],
        },
        attributes: { axis: ['monthly'] },
        transform: { preset: 'reduce-series' },
    });
    const lineCircles = [...lineDiv.querySelectorAll('circle.autkMark')];
    expect(lineCircles.length).toBeGreaterThan(0);
    for (const tick of lineDiv.querySelectorAll('.tick text')) {
        expect(tick.textContent).not.toContain('NaN');
    }
    linePlot.destroy();

    const emptyScatterDiv = makeDiv();
    const emptyScatter = new AutkPlot(emptyScatterDiv, {
        type: 'scatterplot',
        collection: { type: 'FeatureCollection', features: [] },
        attributes: { axis: ['x', 'y'] },
    });
    for (const tick of emptyScatterDiv.querySelectorAll('.tick text')) {
        expect(tick.textContent).not.toContain('NaN');
    }
    emptyScatter.destroy();

    const barDiv = makeDiv();
    const barPlot = new AutkPlot(barDiv, {
        type: 'barchart',
        collection: {
            type: 'FeatureCollection',
            features: [
                { type: 'Feature', geometry: null, properties: { label: 'loss', value: -15 } },
                { type: 'Feature', geometry: null, properties: { label: 'gain', value: 25 } },
            ],
        },
        attributes: { axis: ['label', 'value'] },
    });
    const rects = [...barDiv.querySelectorAll('rect.autkMark')];
    expect(rects).toHaveLength(2);
    for (const rect of rects) {
        const h = Number(rect.getAttribute('height'));
        expect(Number.isFinite(h) && h > 0).toBe(true);
    }
    barPlot.destroy();
});

it('honors style.radius on cumulativechart, densitychart, and radar (R7)', () => {
    const data: FeatureCollection<null> = {
        type: 'FeatureCollection',
        features: [
            { type: 'Feature', geometry: null, properties: { cat: 'A', v: 10, m1: 1, m2: 2, m3: 3 } },
            { type: 'Feature', geometry: null, properties: { cat: 'A', v: 20, m1: 2, m2: 3, m3: 4 } },
            { type: 'Feature', geometry: null, properties: { cat: 'B', v: 30, m1: 3, m2: 1, m3: 2 } },
        ],
    };

    const ecdfDiv = makeDiv();
    const ecdf = new AutkPlot(ecdfDiv, {
        type: 'ecdf',
        collection: data,
        attributes: { axis: ['v', '@transform'] },
        transform: { preset: 'cumulative' },
        style: { radius: 6 },
    });
    expect(ecdfDiv.querySelector('circle.autkMark')?.getAttribute('r')).toBe('6');
    ecdf.destroy();

    const densityDiv = makeDiv();
    const density = new AutkPlot(densityDiv, {
        type: 'density',
        collection: data,
        attributes: { axis: ['v', '@transform'] },
        transform: { preset: 'density' },
        style: { radius: 0 },
    });
    expect(densityDiv.querySelector('circle.autkMark')?.getAttribute('r')).toBe('0');
    density.destroy();

    const radarDiv = makeDiv();
    const radar = new AutkPlot(radarDiv, {
        type: 'radar',
        collection: data,
        attributes: { axis: ['cat', 'm1', 'm2', 'm3', '@transform'] },
        transform: { preset: 'fold' },
        style: { radius: 7 },
    });
    expect(radarDiv.querySelector('circle.autkMark')?.getAttribute('r')).toBe('7');
    radar.destroy();
});
