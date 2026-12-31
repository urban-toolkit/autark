/**
 * Segregated view on every plot type.
 *
 * Direct direction (N:1, N:N): an external selection of features fills only
 * their part of each aggregated mark. Inverse direction (1:N): a selection of
 * aggregated marks sends the share of each feature it covers, and one-to-one
 * plots fill only that share of each feature's mark.
 */

import { fixtureId } from '../../../fixtures/ids';
import { describe, expect, test } from 'vitest';

import * as autkPlot from '../../../../src';
import type { PlotEventData, SelectionShares, UnifiedPlotConfig } from '../../../../src';

import { loadGalleryCollection, withSyntheticEvents } from '../../../fixtures/fixtures';
import { effectiveBox } from '../../../fixtures/svg-geometry';

const number = (node: Element | null | undefined, attribute: string) => Number(node?.getAttribute(attribute));

/** Builds a plot in a detached div and returns DOM helpers. */
function mount(config: UnifiedPlotConfig) {
    const div = document.createElement('div');
    const plot = new autkPlot.AutkPlot(div, config);
    const partials = () => Array.from(div.querySelectorAll('.autkPartial'));
    const mark = (id: string) => div.querySelector(`.autkMark[data-autk-provenance="${id}"]`);
    return { div, plot, partials, mark };
}

const linechart = (resolution: 'month' | 'year' = 'month'): UnifiedPlotConfig => ({
    type: 'linechart',
    collection: withSyntheticEvents(loadGalleryCollection('mnt_neighs_proj.geojson')),
    attributes: { axis: ['sjoin.collect.noise', '@transform'] },
    transform: { preset: 'binning-events', options: { timestamp: 'date', resolution } },
    events: [autkPlot.PlotEvent.CLICK],
});

test('the first local click replaces linked histogram highlights without expanding partial bins', () => {
    const large = 2 ** 40 + 3;
    const features = ([[large, '10:00'], [17, '12:00'], [0, '10:00'], [92, '12:00']] as const).map(([id, hour]) => ({
        type: 'Feature' as const, geometry: null, autkId: fixtureId(id), properties: { hour },
    }));
    const { plot, div, partials } = mount({
        type: 'barchart', collection: { type: 'FeatureCollection', features },
        attributes: { axis: ['hour', '@transform'] }, transform: { preset: 'binning-1d' },
        replaceLinkedSelectionOnClick: true,
        events: [autkPlot.PlotEvent.CLICK],
    });
    const click = (hour: string) => {
        const bar = [...div.querySelectorAll('rect.autkMark')].find(mark => mark.textContent?.startsWith(hour));
        bar!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    };
    plot.setSelection([fixtureId(0)]);
    expect(partials()).toHaveLength(1);
    click('12:00');
    expect(new Set(plot.instance.selection)).toEqual(new Set([17, 92]));
    click('10:00');
    expect(new Set(plot.instance.selection)).toEqual(new Set([0, large, 17, 92]));
    click('12:00');
    expect(new Set(plot.instance.selection)).toEqual(new Set([0, large]));
    plot.setSelection([fixtureId(large)]);
    click('10:00');
    expect(new Set(plot.instance.selection)).toEqual(new Set([0, large]));
    plot.destroy();
});

describe('heatmatrix (N:1)', () => {
    const heatmatrix = (reducer: 'count' | 'avg' = 'count'): UnifiedPlotConfig => ({
        type: 'heatmatrix',
        collection: loadGalleryCollection('mnt_neighs_proj_landuse.geojson'),
        attributes: { axis: ['shape_area', 'landuse'], color: '@transform' },
        transform: { preset: 'binning-2d', options: { binsX: 5, reducer, value: 'shape_leng' } },
    });

    test('count: inner square covers the selected fraction of the cell area', () => {
        const { plot, partials, mark } = mount(heatmatrix());
        const cell = plot.provenance.direct([plot.getFeatureIds()[0]])[2].ids[0];
        const { totalUnits } = plot.provenance.contribution(cell, new Set([0].map(fixtureId)));
        plot.setSelection([plot.getFeatureIds()[0]]);

        const [square] = partials();
        const cellNode = mark(`mark:${cell}`);
        expect(partials()).toHaveLength(1);
        expect(square.getAttribute('data-autk-units')).toBe(`1/${totalUnits}`);
        const [part, whole] = [effectiveBox(square)!, effectiveBox(cellNode)!];
        expect((part.width * part.height) / (whole.width * whole.height)).toBeCloseTo(1 / totalUnits);
    });

    test('avg: half-size inner square colored by the subset value', () => {
        const { plot, partials, mark } = mount(heatmatrix('avg'));
        const cell = plot.provenance.direct([plot.getFeatureIds()[0]])[2].ids[0];
        plot.setSelection([plot.getFeatureIds()[0]]);

        const [square] = partials();
        expect(effectiveBox(square)!.width).toBeCloseTo(effectiveBox(mark(`mark:${cell}`))!.width / 2);
        expect((square as SVGElement).style.fill).not.toBe('');
    });
});

describe('linechart (N:N)', () => {
    test('the subset line holds the selected feature events per bucket', () => {
        const { plot, div, partials } = mount(linechart());
        plot.setSelection([plot.getFeatureIds()[3]]);

        const buckets = plot.provenance.direct([plot.getFeatureIds()[3]])[2].ids;
        expect(div.querySelector('.autkPartialSeries')).not.toBeNull();
        expect(partials().map(p => p.getAttribute('data-autk-provenance')).sort()).toEqual(buckets.map(id => `mark:${id}`).sort());
        for (const node of partials()) {
            const id = node.getAttribute('data-autk-provenance')!.slice('mark:'.length);
            const part = plot.provenance.contribution(id, new Set([3].map(fixtureId)));
            expect(node.getAttribute('data-autk-units')).toBe(`${part.selectedUnits}/${part.totalUnits}`);
        }
    });

    test('count parts fit inside the plot: the y axis starts at 0', () => {
        const { plot, partials } = mount(linechart());
        plot.setSelection(Array.from({ length: 13 }, (_, i) => fixtureId(i)));

        // Parts with different values must sit at different heights, not clamped at the bottom.
        const heights = new Set(partials().map(p => number(p, 'cy').toFixed(3)));
        expect(heights.size).toBeGreaterThan(1);
    });

    test('a feature with many events in one bucket weighs that many units', () => {
        // Feature 3 has four synthetic events, all in 2024.
        const { plot, partials } = mount(linechart('year'));
        plot.setSelection([plot.getFeatureIds()[3]]);
        const total = plot.provenance.contribution('bucket:2024', new Set([3].map(fixtureId))).totalUnits;
        expect(partials()[0].getAttribute('data-autk-units')).toBe(`4/${total}`);
    });

    test('clicking a bucket emits the share of each feature it covers', () => {
        const { div, plot } = mount(linechart());
        const emitted: PlotEventData[] = [];
        plot.instance.events.on(autkPlot.PlotEvent.CLICK, (data) => emitted.push(data));

        div.querySelectorAll('.autkMark')[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));

        const { selection, shares } = emitted[0];
        expect(Object.keys(shares!).map(Number).sort((a, b) => a - b)).toEqual([...selection].sort((a, b) => a - b));
        for (const [id, entry] of Object.entries(shares!)) {
            const events = plot.provenance.contributions.filter(u => u.source === `feature:${id}`).length;
            expect(entry!.feature!.totalUnits).toBe(events);
            expect(entry!.feature!.selectedUnits).toBeGreaterThan(0);
        }
        expect(Object.values(shares!).some(s => s?.feature && s.feature.selectedUnits < s.feature.totalUnits)).toBe(true);
    });
});

describe('one-to-one plots receiving shares (1:N inverse direction)', () => {
    const shares: SelectionShares = {
        [fixtureId(0)]: { feature: { selectedUnits: 1, totalUnits: 4 } },
        [fixtureId(3)]: { feature: { selectedUnits: 3, totalUnits: 3 } },
    };
    const ids = Object.keys(shares).map(id => fixtureId(Number(id)));
    const collection = () => loadGalleryCollection('mnt_neighs_proj.geojson');

    test('scatterplot: inner disc area is the share of the point', () => {
        const { plot, partials } = mount({ type: 'scatterplot', collection: collection(), attributes: { axis: ['shape_area', 'shape_leng'] } });
        plot.instance.setSelection(ids, shares);

        const radius = (id: string) => effectiveBox(partials().find(p => p.getAttribute('data-autk-provenance') === id))!.width / 2;
        expect(radius('mark:feature:0')).toBeCloseTo(5 * Math.sqrt(1 / 4));
        expect(radius('mark:feature:3')).toBeCloseTo(5);
    });

    test('scatterplot without shares keeps the whole-point highlight', () => {
        const { plot, partials } = mount({ type: 'scatterplot', collection: collection(), attributes: { axis: ['shape_area', 'shape_leng'] } });
        plot.instance.setSelection(ids);
        expect(partials()).toHaveLength(0);
    });

    test('barchart: one-to-one bar filled up to the share', () => {
        const { plot, partials, mark } = mount({ type: 'barchart', collection: collection(), attributes: { axis: ['ntaname', 'shape_area'] } });
        plot.instance.setSelection(ids, shares);

        const part = partials().find(p => p.getAttribute('data-autk-provenance') === 'mark:feature:0');
        expect(effectiveBox(part)!.height).toBeCloseTo(effectiveBox(mark('mark:feature:0'))!.height / 4);
    });

    test('table: covered rows pinned to the top and filled up to the share', () => {
        const { div, plot } = mount({ type: 'table', collection: collection(), attributes: { axis: ['ntaname', 'shape_area'] } });
        plot.instance.setSelection(ids, shares);

        const rows = Array.from(div.querySelectorAll<HTMLTableRowElement>('tbody tr'));
        expect(rows.map(r => r.getAttribute('data-autk-units')).filter(Boolean).sort()).toEqual(['1/4', '3/3']);
        expect(rows.find(r => r.getAttribute('data-autk-units') === '1/4')!.style.backgroundImage).toMatch(/ 25(\.0+)?%/);
    });

    test('parallel coordinates: overlay covers the share of the polyline length', () => {
        const { plot, partials } = mount({ type: 'parallel-coordinates', collection: collection(), attributes: { axis: ['shape_area', 'shape_leng'] } });
        plot.instance.setSelection(ids, shares);

        const dash = (id: string) => {
            const part = partials().find(p => p.getAttribute('data-autk-provenance') === id) as SVGElement | undefined;
            // A browser serializes a dash array style with commas ("0.25, 1").
            return part ? (part.getAttribute('stroke-dasharray') ?? part.style.strokeDasharray).replace(/,\s*/g, ' ') : undefined;
        };
        expect(dash('mark:feature:0')).toBe('0.25 1');
        expect(dash('mark:feature:3')).toBe('1 1');
    });
});

describe('linked views end to end', () => {
    test('a bucket clicked in the linechart fills only the covered share of each scatter point', () => {
        const line = mount(linechart());
        const scatter = mount({
            type: 'scatterplot',
            collection: withSyntheticEvents(loadGalleryCollection('mnt_neighs_proj.geojson')),
            attributes: { axis: ['shape_area', 'shape_leng'] },
        });
        line.plot.instance.events.on(autkPlot.PlotEvent.CLICK, ({ selection, shares }) => scatter.plot.instance.setSelection(selection, shares));

        line.div.querySelectorAll('.autkMark')[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));

        const units = scatter.partials().map(p => p.getAttribute('data-autk-units'));
        expect(units.length).toBe(line.plot.instance.selection.length);
        expect(units.some(u => { const [k, n] = u!.split('/').map(Number); return k < n; })).toBe(true);
    });
});
