/** Touch brushes that are cancelled, or interrupted by a resize or a touch mode change. */
import type { FeatureCollection } from 'geojson';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AutkPlot, PlotEvent } from '../../../../src';
import type { PlotEventData, UnifiedPlotConfig } from '../../../../src';

const largeId = 2 ** 40 + 85;
const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [0, 5, 10, 10].map((x, i) => ({
        type: 'Feature', autkId: [0, 37, largeId, 81][i],
        geometry: { type: 'Point', coordinates: [i, i] },
        properties: { x, y: x * 10, category: ['low', 'middle', 'high', 'high'][i] },
    })),
};

// D3 installs touch listeners only where touch is available.
const prototype = SVGElement.prototype as unknown as Record<string, unknown>;
let added = false;
beforeEach(() => {
    added = !('ontouchstart' in prototype);
    if (added) prototype.ontouchstart = null;
});
afterEach(() => {
    if (added) delete prototype.ontouchstart;
    document.body.replaceChildren();
});

function mount(config: Partial<UnifiedPlotConfig> = {}, type = PlotEvent.BRUSH as PlotEvent.BRUSH | PlotEvent.BRUSH_X) {
    const div = document.createElement('div');
    div.style.width = '360px';
    document.body.appendChild(div);
    const plot = new AutkPlot(div, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['x', 'y'] },
        events: [type],
        width: 360,
        height: 340,
        margins: { left: 40, right: 20, top: 40, bottom: 40 },
        ...config,
    } as UnifiedPlotConfig);
    const all: PlotEventData[] = [];
    plot.events.on(type, data => { all.push(data); });
    const ends = () => all.filter(event => event.phase === 'end');
    const overlay = () => div.querySelector<SVGRectElement>('.autkBrush .overlay')!;

    let target = overlay();
    /** Sends one touch event at a fraction of the plot area; `other` is a finger elsewhere on the page. */
    const touch = (name: string, x: number, y: number, other?: Touch) => {
        if (name === 'touchstart') target = overlay();
        const rect = target.getBoundingClientRect();
        const point = new Touch({ identifier: 1, target, clientX: rect.left + x * rect.width, clientY: rect.top + y * rect.height });
        const active = name === 'touchend' || name === 'touchcancel' ? [] : [point];
        target.dispatchEvent(new TouchEvent(name, {
            bubbles: true, cancelable: true, view: window,
            touches: other ? [...active, other] : active, targetTouches: active, changedTouches: [point],
        }));
    };
    const drag = (from: [number, number], to: [number, number], last = 'touchend') => {
        touch('touchstart', ...from);
        touch('touchmove', ...to);
        touch(last, ...to);
    };
    const highlight = () => Array.from(div.querySelectorAll<SVGElement>('.autkMark')).map(mark => mark.style.cssText);
    const parts = () => Array.from(div.querySelectorAll('.autkPartial')).map(part => part.getAttribute('data-autk-units'));
    const rectangle = () => {
        const node = div.querySelector('.autkBrush .selection')!;
        return ['x', 'y', 'width', 'height'].map(name => node.getAttribute(name));
    };
    return { div, plot, all, ends, touch, drag, highlight, parts, rectangle };
}

const bars: Partial<UnifiedPlotConfig> = {
    type: 'barchart',
    attributes: { axis: ['category', '@transform'] },
    transform: { preset: 'binning-1d' },
} as Partial<UnifiedPlotConfig>;

const settle = () => new Promise<void>(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
});

describe('cancelled touch brush', () => {
    it.each([['scatter', {}, PlotEvent.BRUSH], ['aggregated bars', bars, PlotEvent.BRUSH_X]] as const)(
        'restores a local selection on %s', (_name, config, type) => {
            const chart = mount(config, type);
            chart.drag([0.01, 0.01], [0.6, 0.99]);
            const before = chart.ends()[0];
            expect(before.selection.length).toBeGreaterThan(0);
            const state = () => [chart.plot.selection, chart.plot.instance.selectionPath, chart.highlight(), chart.parts(), chart.rectangle()];
            const saved = structuredClone(state());
            expect(chart.plot.instance.selectionPath?.direction).toBe('inverse');
            chart.all.length = 0;

            chart.drag([0.01, 0.01], [0.99, 0.99], 'touchcancel');

            expect(state()).toEqual(saved);
            expect(chart.ends()).toEqual([before]);
            chart.plot.destroy();
        });

    it.each([['scatter', {}, PlotEvent.BRUSH], ['aggregated bars', bars, PlotEvent.BRUSH_X]] as const)(
        'restores an external selection and its partial coverage on %s', (_name, config, type) => {
            const chart = mount(config, type);
            const shares = { [largeId]: { feature: { selectedUnits: 1, totalUnits: 4 } } };
            chart.plot.setSelection(chart.plot.getFeatureIds().filter(id => id === largeId), shares);
            const state = () => [chart.plot.selection, chart.plot.instance.selectionPath, chart.highlight(), chart.parts()];
            const saved = structuredClone(state());
            expect(chart.parts().length).toBeGreaterThan(0);

            chart.drag([0.01, 0.01], [0.6, 0.99], 'touchcancel');

            expect(state()).toEqual(saved);
            expect(chart.plot.instance.selectionPath?.direction).toBe('direct');
            expect(chart.ends()).toHaveLength(1);
            expect(chart.ends()[0]).toMatchObject({ selection: [largeId], shares, extent: null });
            chart.plot.destroy();
        });
});

describe('interrupted touch brush', () => {
    it('restores the selected share when a toolbar finger was down before the brush', () => {
        const chart = mount({ touchMode: 'brush' });
        chart.plot.updateCollection({ ...collection, features: collection.features.filter(f => f.properties?.x !== 5).reverse() });
        const shares = { [largeId]: { feature: { selectedUnits: 1, totalUnits: 4 } } };
        chart.plot.setSelection(chart.plot.getFeatureIds().filter(id => id === largeId), shares);
        const button = document.body.appendChild(document.createElement('button'));
        const other = new Touch({ identifier: 2, target: button, clientX: 5, clientY: 5 });
        chart.touch('touchstart', 0, 0, other);
        chart.touch('touchmove', 0.6, 1, other);
        expect(chart.plot.selection).toEqual([0]);
        chart.touch('touchcancel', 0.6, 1, other);
        expect(chart.ends()).toHaveLength(1);
        expect(chart.ends()[0]).toMatchObject({ selection: [largeId], shares, extent: null });
        expect(chart.plot.instance.selectionPath?.direction).toBe('direct');
        expect(chart.parts()).toEqual(['1/4']);
        chart.plot.destroy();
    });

    it('keeps the original axis in control when another axis receives a touch', () => {
        const chart = mount({ type: 'parallel-coordinates', touchMode: 'brush', events: [PlotEvent.BRUSH_Y] });
        const ends: PlotEventData[] = [];
        chart.plot.events.on(PlotEvent.BRUSH_Y, data => { if (data.phase === 'end') ends.push(data); });
        chart.plot.setBrushExtent({ dimension: 'x', pixels: { y: [0, 100] } });
        const prior = chart.plot.selection;
        const rect = chart.rectangle();
        const second = chart.div.querySelector<SVGRectElement>('[autkBrushId="y"] .overlay')!;
        const other = new Touch({ identifier: 2, target: second, clientX: 300, clientY: 200 });
        chart.touch('touchstart', 0.5, 0.3);
        chart.touch('touchmove', 0.5, 0.9);
        for (const type of ['touchstart', 'touchmove', 'touchend']) {
            second.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, view: window,
                touches: type === 'touchend' ? [] : [other], changedTouches: [other] }));
        }
        expect(ends).toHaveLength(0);
        chart.touch('touchcancel', 0.5, 0.9);
        expect(ends).toHaveLength(1);
        expect(ends[0].extent?.dimension).toBe('x');
        expect(chart.rectangle()).toEqual(rect);
        expect(chart.plot.selection).toEqual(prior);
        chart.plot.destroy();
    });

    it.each(['touchend', 'touchcancel'])('waits for %s before resizing, then keeps the data extent', async (last) => {
        const chart = mount({ width: 'auto', preserveBrushOnResize: 'data' });
        const width = () => Number(chart.div.querySelector('svg')!.getAttribute('width'));
        chart.touch('touchstart', 0.01, 0.01);
        chart.touch('touchmove', 0.4, 0.6);
        chart.div.style.width = '600px';
        await settle();
        expect(width()).toBe(360);
        chart.touch('touchmove', 0.6, 0.99);
        chart.touch(last, 0.6, 0.99);
        expect(chart.ends()).toHaveLength(1);
        const committed = chart.ends()[0];
        expect(committed.selection).toEqual(last === 'touchend' ? [0, 37] : []);
        await settle();

        expect(width()).toBe(600);
        expect(chart.ends()).toHaveLength(1);
        expect(chart.plot.selection).toEqual(committed.selection);
        if (last === 'touchend') {
            // The brush still covers the same share of the axis, so the same data range.
            const node = chart.div.querySelector<SVGRectElement>('.autkBrush .selection')!;
            const overlay = chart.div.querySelector<SVGRectElement>('.autkBrush .overlay')!;
            const ratio = Number(node.getAttribute('width')) / Number(overlay.getAttribute('width'));
            expect(ratio).toBeCloseTo(0.59, 2);
        }
        chart.drag([0, 0], [1, 1]);
        expect(chart.ends()).toHaveLength(2);
        expect(chart.ends()[1].selection).toEqual([0, 37, largeId, 81]);
        chart.plot.destroy();
    });

    it.each(['touchend', 'touchcancel'])('completes with %s after a second finger switches to scroll', (last) => {
        const chart = mount({ touchMode: 'brush' });
        const button = document.body.appendChild(document.createElement('button'));
        const other = new Touch({ identifier: 2, target: button, clientX: 5, clientY: 5 });
        const action = () => chart.div.querySelector<SVGGElement>('.autkBrush')!.style.touchAction;
        chart.touch('touchstart', 0.01, 0.01);
        chart.touch('touchmove', 0.6, 0.99);
        chart.plot.setTouchMode('scroll');
        // The brushing finger lifts first, while the other one still holds the button.
        chart.touch(last, 0.6, 0.99, other);
        expect(chart.ends()).toHaveLength(1);
        expect(chart.ends()[0].selection).toEqual(last === 'touchend' ? [0, 37] : []);

        expect(action()).toBe('pan-y pinch-zoom');
        const count = chart.all.length;
        chart.drag([0, 0], [1, 1]);
        expect(chart.all).toHaveLength(count);

        chart.plot.setTouchMode('brush');
        expect(action()).toBe('none');
        chart.drag([0, 0], [1, 1]);
        expect(chart.ends()).toHaveLength(2);
        expect(chart.ends()[1].selection).toEqual([0, 37, largeId, 81]);
        chart.plot.destroy();
    });
});
