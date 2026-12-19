import * as d3 from 'd3';
import type { FeatureCollection } from 'geojson';
import { afterEach, describe, expect, it } from 'vitest';

import { AutkPlot, PlotEvent } from '../src';
import type { UnifiedPlotConfig, PlotEventData } from '../src';

const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [0, 5, 10].map((x, i) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [i, i] },
        properties: { x, y: x * 10, category: ['low', 'middle', 'high'][i], series: [1, 2, 3] },
    })),
};

function brush(config: Omit<UnifiedPlotConfig, 'collection'>, event: PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y, dimension = '0') {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const plot = new AutkPlot(div, {
        ...config, collection, events: [event], width: 360, height: 340,
        margins: { left: 40, right: 20, top: 40, bottom: 40 },
    });
    const instance = plot.instance as unknown as { _brushBehaviors: Map<string, d3.BrushBehavior<unknown>> };
    const behavior = instance._brushBehaviors.get(dimension)!;
    const group = d3.select(div.querySelector<SVGGElement>(dimension === '0' ? '.autkBrush' : `[autkBrushId="${dimension}"]`)!);
    const emitted: PlotEventData[] = [];
    plot.instance.events.on(event, data => emitted.push(data));
    return {
        div, plot, emitted, group,
        move(selection: d3.BrushSelection | null) {
            group.call(behavior.move, selection);
            return emitted.at(-1);
        },
    };
}

afterEach(() => document.body.replaceChildren());

describe('Brush extent', () => {
    it('reports a numeric range per brushed axis and null on clear', () => {
        const { move } = brush({ type: 'scatterplot', attributes: { axis: ['x', 'y'] } }, PlotEvent.BRUSH);
        const result = move([[0, 0], [300, 260]]);
        expect(result?.extent).toMatchObject({ pixels: { x: [0, 300], y: [0, 260] }, data: {
            x: { kind: 'numeric', domain: [0, 10] }, y: { kind: 'numeric', domain: [0, 100] },
        } });
        expect(result?.selection).toEqual([0, 1, 2]);
        expect(move(null)).toMatchObject({ selection: [], extent: null });
    });

    it('reports data extents and selects marks from the same manual domains', () => {
        const { move } = brush({ type: 'scatterplot', attributes: { axis: ['x', 'y'] },
            scales: { x: { domain: [0, 20] }, y: { domain: [0, 100] } } }, PlotEvent.BRUSH);
        expect(move([[0, 0], [90, 260]])).toMatchObject({ selection: [0, 1], extent: { data: {
            x: { kind: 'numeric', domain: [0, 6] }, y: { kind: 'numeric', domain: [0, 100] },
        } } });
    });

    it('reports raw overlapping bar bands, including an empty range in a gap', () => {
        const { div, move } = brush({ type: 'barchart', attributes: { axis: ['category', 'y'] },
            ticks: { x: { label: key => key.toUpperCase() } } }, PlotEvent.BRUSH_X);
        const bar = div.querySelector('rect.autkMark')!;
        const x = Number(bar.getAttribute('x'));
        expect(move([x, x + 1])?.extent).toMatchObject({ pixels: { x: [x, x + 1] }, data: { x: { kind: 'categorical', keys: ['low'] } } });
        expect(move([1, 2])?.extent).toMatchObject({ pixels: { x: [1, 2] }, data: { x: { kind: 'categorical', keys: [] } } });
    });

    it('reports raw line buckets rather than ranks or display labels', () => {
        const { move } = brush({ type: 'linechart', attributes: { axis: ['series', '@transform'] },
            transform: { preset: 'reduce-series' }, ticks: { x: { label: key => `Bucket ${key}` } } }, PlotEvent.BRUSH_X);
        expect(move([130, 170])?.extent).toMatchObject({ pixels: { x: [130, 170] }, data: { x: { kind: 'categorical', keys: ['1'] } } });
    });

    it('reports the named dimension of a parallel coordinates brush', () => {
        const { move } = brush({ type: 'parallel-coordinates', attributes: { axis: ['x', 'category'] } }, PlotEvent.BRUSH_Y, 'category');
        expect(move([0, 260])?.extent).toMatchObject({ dimension: 'category', pixels: { y: [0, 260] },
            data: { y: { kind: 'categorical', keys: ['low', 'middle', 'high'] } } });
    });

    it('still reports pixels for plots without Cartesian scales', () => {
        const { move } = brush({ type: 'pie', attributes: { axis: ['category', '@transform'] }, transform: { preset: 'binning-1d' } }, PlotEvent.BRUSH);
        expect(move([[30, 40], [60, 80]])?.extent).toMatchObject({ pixels: { x: [30, 60], y: [40, 80] } });
    });
});

describe('Data-space brush replay', () => {
    it('round trips symlog and reversed y coordinates silently and preserves pixel replay', () => {
        const { plot, group, move, emitted } = brush({
            type: 'scatterplot', attributes: { axis: ['x', 'y'] },
            scales: { x: { domain: [-10, 10], symlogConstant: 2 }, y: { domain: [0, 100] } },
        }, PlotEvent.BRUSH);
        const extent = move([[60, 52], [270, 208]])!.extent!;
        const before = emitted.length;
        plot.setBrushExtent(null);
        expect(plot.setBrushExtent({ data: extent.data! })).toEqual({ applied: true, clipped: false });
        const bounds = d3.brushSelection(group.node()!) as [[number, number], [number, number]];
        expect(bounds[0][0]).toBeCloseTo(60);
        expect(bounds[1][0]).toBeCloseTo(270);
        expect(bounds[0][1]).toBeCloseTo(52);
        expect(bounds[1][1]).toBeCloseTo(208);
        expect(plot.selection).toEqual(plot.getFeatureIndex().idsAt([1]));
        plot.setBrushExtent({ ...extent, data: { x: { kind: 'numeric', domain: [0, 1] } } });
        expect(d3.brushSelection(group.node()!)).toEqual([[60, 52], [270, 208]]);
        expect(emitted).toHaveLength(before);
    });

    it('emits numeric domains and replays them directly', () => {
        const { plot, move, group } = brush({ type: 'scatterplot', attributes: { axis: ['x', 'y'] } }, PlotEvent.BRUSH);
        const x = move([[60, 0], [240, 260]])!.extent!.data!.x!;
        expect(x).toEqual({ kind: 'numeric', domain: [2, 8] });
        plot.setBrushExtent(null);
        expect(plot.setBrushExtent({ data: { x } }).applied).toBe(true);
        expect(d3.brushSelection(group.node()!)).toEqual([[60, 0], [240, 260]]);
    });

    it('clips partial ranges and rejects invalid requests before changing selection or either axis', () => {
        const { plot, group, emitted } = brush({ type: 'scatterplot', attributes: { axis: ['x', 'y'] } }, PlotEvent.BRUSH);
        const x = { kind: 'numeric' as const, domain: [-5, 6] as [number, number] };
        expect(plot.setBrushExtent({ data: { x } }, { selection: [] })).toEqual({ applied: true, clipped: true });
        const bounds = d3.brushSelection(group.node()!);
        expect(bounds).toEqual([[0, 0], [180, 260]]);
        expect(plot.selection).toEqual([]);
        for (const range of [[200, 300], [70, 60], [NaN, 10]] as [number, number][]) {
            expect(plot.setBrushExtent({ data: { x, y: { kind: 'numeric', domain: range } } },
                { selection: plot.getFeatureIndex().idsAt([0]) })).toEqual({
                applied: false, reason: range[0] === 200 ? 'outside' : 'invalid',
            });
            expect(d3.brushSelection(group.node()!)).toEqual(bounds);
            expect(plot.selection).toEqual([]);
        }
        expect(emitted).toHaveLength(0);
    });

    it('selects exactly the requested adjacent unpadded bins and rejects gaps or missing keys', () => {
        const { plot, group } = brush({ type: 'barchart', attributes: { axis: ['category', 'y'] },
            style: { barPadding: 0 } }, PlotEvent.BRUSH_X);
        const restore = (...keys: string[]) => plot.setBrushExtent({ data: { x: { kind: 'categorical', keys } } });
        for (const [index, key] of ['low', 'middle', 'high'].entries()) {
            expect(restore(key)).toEqual({ applied: true, clipped: false });
            expect(plot.selection).toEqual(plot.getFeatureIndex().idsAt([index]));
        }
        restore('middle', 'low');
        const bounds = d3.brushSelection(group.node()!);
        expect(restore('low', 'high')).toEqual({ applied: false, reason: 'disjoint' });
        expect(restore('missing')).toEqual({ applied: false, reason: 'invalid' });
        expect(d3.brushSelection(group.node()!)).toEqual(bounds);
        expect(plot.selection).toEqual(plot.getFeatureIndex().idsAt([0, 1]));
    });

    it('projects onto the new domain and width after a redraw, including empty matches', () => {
        const host = document.body.appendChild(document.createElement('div'));
        host.style.width = '360px';
        const plot = new AutkPlot(host, {
            type: 'scatterplot', collection, attributes: { axis: ['x', 'y'] }, events: [PlotEvent.BRUSH],
            width: 'auto', height: 340, margins: { left: 40, right: 20, top: 40, bottom: 40 },
        });
        const extent = { data: { x: { kind: 'numeric' as const, domain: [4, 6] as [number, number] } } };
        try {
            plot.setBrushExtent(extent);
            expect(plot.selection).toEqual(plot.getFeatureIndex().idsAt([1]));
            host.style.width = '560px';
            plot.updateCollection({ ...collection, features: collection.features.map(f => ({
                ...f, properties: { ...f.properties, x: Number(f.properties!.x) * 2 },
            })) });
            expect(plot.setBrushExtent(extent)).toEqual({ applied: true, clipped: false });
            expect(plot.selection).toEqual([]);
            expect(d3.brushSelection(host.querySelector<SVGGElement>('.autkBrush')!)).toEqual([[100, 0], [150, 260]]);
        } finally {
            plot.destroy();
        }
    });

    it('leaves unsupported charts and wrong-axis requests untouched', () => {
        const pie = brush({ type: 'pie', attributes: { axis: ['category', '@transform'] },
            transform: { preset: 'binning-1d' } }, PlotEvent.BRUSH);
        const y = { kind: 'numeric' as const, domain: [0, 5] as [number, number] };
        expect(pie.plot.setBrushExtent({ data: { y } })).toEqual({ applied: false, reason: 'no-scale' });
        const bar = brush({ type: 'barchart', attributes: { axis: ['category', 'y'] } }, PlotEvent.BRUSH_X);
        expect(bar.plot.setBrushExtent({ data: { y } })).toEqual({ applied: false, reason: 'invalid' });
        expect(d3.brushSelection(bar.group.node()!)).toBeNull();
    });

    it('targets a named point axis and preserves explicit IDs', () => {
        const { plot, group } = brush({ type: 'parallel-coordinates', attributes: { axis: ['x', 'category'] } },
            PlotEvent.BRUSH_Y, 'category');
        const data = { y: { kind: 'categorical' as const, keys: ['middle'] } };
        const selection = plot.getFeatureIndex().idsAt([0]);
        expect(plot.setBrushExtent({ data, dimension: 'category' }, { selection }).applied).toBe(true);
        expect(plot.setBrushExtent({ data, dimension: 'missing' })).toEqual({ applied: false, reason: 'no-scale' });
        expect(plot.selection).toEqual(selection);
        expect(d3.brushSelection(group.node()!)).not.toBeNull();
        plot.setBrushExtent(null);
        expect(d3.brushSelection(group.node()!)).toBeNull();
    });
});
