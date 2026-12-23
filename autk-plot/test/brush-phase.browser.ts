import * as d3 from 'd3';
import type { FeatureCollection } from 'geojson';
import { afterEach, describe, expect, it } from 'vitest';
import { linked } from '@urban-toolkit/autk-ui';

import { AutkPlot, PlotEvent } from '../src';
import type { PlotConfig, PlotEventData } from '../src';

const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [0, 5, 10].map((x, i) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [i, i] },
        properties: { x, y: x * 10, category: ['low', 'middle', 'high'][i] },
    })),
};

function createScatter(events: PlotEvent[] = [PlotEvent.BRUSH], width = 360, scales?: PlotConfig['scales']) {
    const div = document.createElement('div');
    document.body.appendChild(div);
    const plot = new AutkPlot(div, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['x', 'y'] },
        events,
        scales,
        width,
        height: 340,
        margins: { left: 40, right: 20, top: 40, bottom: 40 },
    });
    const overlay = div.querySelector<SVGRectElement>('.autkBrush .overlay')!;
    const instance = plot.instance as unknown as { _brushBehaviors: Map<string, d3.BrushBehavior<unknown>> };
    const behavior = instance._brushBehaviors.get('0')!;
    const group = d3.select(div.querySelector<SVGGElement>('.autkBrush')!);
    return { div, plot, overlay, behavior, group };
}

function dragBrush(overlay: SVGRectElement, fromOffset: [number, number], toOffset: [number, number]) {
    const rect = overlay.getBoundingClientRect();
    const x0 = rect.left + fromOffset[0];
    const y0 = rect.top + fromOffset[1];
    const x1 = rect.left + toOffset[0];
    const y1 = rect.top + toOffset[1];

    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x0, clientY: y0, view: window }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, clientX: (x0 + x1) / 2, clientY: (y0 + y1) / 2, view: window }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, clientX: x1, clientY: y1, view: window }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: x1, clientY: y1, view: window }));
}

function clickOverlayToClear(overlay: SVGRectElement) {
    const rect = overlay.getBoundingClientRect();
    const x = rect.left + 5;
    const y = rect.top + 5;
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, view: window }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, view: window }));
}

afterEach(() => document.body.replaceChildren());

describe('Brush phase, source, and linked views', () => {
    it('brushes a symmetric log scatter axis in data units and retains the zero-valued point', () => {
        const { div, overlay, plot } = createScatter([PlotEvent.BRUSH], 360, {
            x: { domain: [0, 99], symlogConstant: 1 },
            y: { domain: [0, 100] },
        });
        const width = Number(overlay.getAttribute('width'));
        const height = Number(overlay.getAttribute('height'));
        const marks = div.querySelectorAll('circle.autkMark');
        expect(Number(marks[0].getAttribute('cx'))).toBe(0);
        expect(Number(marks[1].getAttribute('cx'))).toBeCloseTo(width * Math.log1p(5) / Math.log1p(99));
        const committed: PlotEventData[] = [];
        plot.instance.events.on(PlotEvent.BRUSH, data => { if (data.phase === 'end') committed.push(data); });

        dragBrush(overlay, [0, 0], [width / 2, height]);

        expect(committed).toHaveLength(1);
        expect(committed[0].selection).toEqual([0, 1]);
        const x = committed[0].extent?.data?.x;
        expect(x?.kind).toBe('numeric');
        if (x?.kind === 'numeric') {
            expect(x.domain[0]).toBe(0);
            expect(x.domain[1]).toBeCloseTo(9, 1);
        }
        plot.destroy();
    });

    it('emits start, brush, and end phases with pointer source, firing end once even when released outside the chart', () => {
        const { overlay, plot } = createScatter([PlotEvent.BRUSH]);
        const all: PlotEventData[] = [];
        const committed: PlotEventData[] = [];

        plot.instance.events.on(PlotEvent.BRUSH, (data) => {
            all.push(data);
            if (data.phase === 'end') committed.push(data);
        });

        // Drag from inside the plot and release far outside the chart bounds
        dragBrush(overlay, [2, 2], [600, 600]);

        expect(all.some((e) => e.phase === 'start')).toBe(true);
        expect(all.some((e) => e.phase === 'brush')).toBe(true);
        expect(committed).toHaveLength(1);
        expect(committed[0].phase).toBe('end');
        expect(committed[0].source).toBe('pointer');
        expect(committed[0].selection).toEqual([0, 1, 2]);
        expect(committed[0].extent).not.toBeNull();
    });

    it('carries phase and source through the brush clear path (extent: null)', () => {
        const { overlay, plot, group, behavior } = createScatter([PlotEvent.BRUSH]);
        const committed: PlotEventData[] = [];

        plot.instance.events.on(PlotEvent.BRUSH, (data) => {
            if (data.phase === 'end') committed.push(data);
        });

        dragBrush(overlay, [0, 0], [310, 270]);
        expect(committed).toHaveLength(1);
        expect(committed[0].selection).toEqual([0, 1, 2]);

        // Clear by clicking on the brush overlay
        clickOverlayToClear(overlay);
        expect(committed).toHaveLength(2);
        expect(committed[1]).toMatchObject({
            selection: [],
            extent: null,
            phase: 'end',
            source: 'pointer',
        });

        // Programmatic brush move and clear report source: 'api'
        group.call(behavior.move, [[0, 0], [300, 260]]);
        group.call(behavior.move, null);
        expect(committed).toHaveLength(4);
        expect(committed[2]).toMatchObject({ selection: [0, 1, 2], phase: 'end', source: 'api' });
        expect(committed[3]).toMatchObject({ selection: [], extent: null, phase: 'end', source: 'api' });
    });

    it('preserves setSelection suppression of brush emissions when clearing brush visuals', () => {
        const { overlay, plot } = createScatter([PlotEvent.BRUSH]);
        const events: PlotEventData[] = [];

        plot.instance.events.on(PlotEvent.BRUSH, (data) => events.push(data));
        dragBrush(overlay, [0, 0], [310, 270]);
        const countAfterDrag = events.length;
        expect(countAfterDrag).toBeGreaterThan(0);

        // External setSelection clears brush visuals without emitting BRUSH events
        plot.instance.setSelection([1]);
        expect(events).toHaveLength(countAfterDrag);
    });

    it('links two plots via autk-ui linked(): one committed update on brush end, clear propagation, and zero echoes', () => {
        const left = createScatter([PlotEvent.BRUSH]);
        const right = createScatter([PlotEvent.BRUSH]);

        const selection = linked<number[]>({ initial: [] });
        const rightUpdates: number[][] = [];
        const leftUpdates: number[][] = [];

        selection.connect('left', (ids) => {
            leftUpdates.push(ids);
            left.plot.instance.setSelection(ids);
        }, { replay: false });
        selection.connect('right', (ids) => {
            rightUpdates.push(ids);
            right.plot.instance.setSelection(ids);
        }, { replay: false });

        left.plot.instance.events.on(PlotEvent.BRUSH, (e) => {
            if (e.phase === 'end') selection.publish(e.selection, 'left');
        });
        right.plot.instance.events.on(PlotEvent.BRUSH, (e) => {
            if (e.phase === 'end') selection.publish(e.selection, 'right');
        });

        // Drag on left plot -> exactly one committed update on right plot, no echo back to left
        dragBrush(left.overlay, [0, 0], [310, 270]);
        expect(rightUpdates).toEqual([[0, 1, 2]]);
        expect(leftUpdates).toEqual([]);

        // Clear brush on left plot -> propagates empty selection to right plot once
        clickOverlayToClear(left.overlay);
        expect(rightUpdates).toEqual([[0, 1, 2], []]);
        expect(leftUpdates).toEqual([]);
    });

    it('redraws a saved brush at a different width while keeping its saved IDs', () => {
        const narrow = createScatter();
        const commits: PlotEventData[] = [];
        narrow.plot.instance.events.on(PlotEvent.BRUSH, (event) => {
            if (event.phase === 'end') commits.push(event);
        });
        dragBrush(narrow.overlay, [50, 20], [200, 180]);
        const extent = commits[0].extent!;
        expect(extent.normalized?.x).toBeDefined();

        const wide = createScatter([PlotEvent.BRUSH], 660);
        const restoredEvents: PlotEventData[] = [];
        wide.plot.instance.events.on(PlotEvent.BRUSH, (event) => restoredEvents.push(event));
        wide.plot.instance.setBrushExtent({ pixels: {}, normalized: extent.normalized }, { selection: [2] });
        const rect = wide.div.querySelector('.autkBrush .selection')!;
        const overlayWidth = Number(wide.overlay.getAttribute('width'));
        const [start, end] = extent.normalized!.x!;
        expect(Number(rect.getAttribute('x'))).toBeCloseTo(start * overlayWidth);
        expect(Number(rect.getAttribute('width'))).toBeCloseTo((end - start) * overlayWidth);
        expect(wide.plot.instance.selection).toEqual([2]);
        expect(restoredEvents).toEqual([]);
    });

    it('restores a vertical axis brush via setBrushExtent() on parallel coordinates using axis coordinates', () => {
        const div = document.createElement('div');
        document.body.appendChild(div);
        const plot = new AutkPlot(div, {
            type: 'parallel-coordinates',
            collection,
            attributes: { axis: ['x', 'y'] },
            events: [PlotEvent.BRUSH_Y],
            width: 360,
            height: 300,
            margins: { left: 40, right: 40, top: 30, bottom: 30 },
        });
        const brushes = div.querySelectorAll<SVGGElement>('.autkBrush');
        expect(brushes.length).toBeGreaterThanOrEqual(2);
        const secondAxis = brushes[1].getAttribute('autkBrushId') ?? '1';

        // Brush only the top half of the second axis (high y values: features 1 and/or 2, excluding 0 at the bottom)
        plot.instance.setBrushExtent({ pixels: { y: [0, 110] }, dimension: secondAxis });
        expect(plot.instance.selection.length).toBeGreaterThan(0);
        expect(plot.instance.selection).not.toContain(0);

        // Clear via null
        plot.instance.setBrushExtent(null);
        expect(plot.instance.selection).toEqual([]);
    });

    it.each([PlotEvent.BRUSH, PlotEvent.BRUSH_X, PlotEvent.BRUSH_Y] as const)('commits the previous %s state after a cancelled touch', (type) => {
        // D3 installs touch listeners only where touch is available.
        const prototype = SVGElement.prototype as unknown as Record<string, unknown>;
        const added = !('ontouchstart' in prototype);
        if (added) prototype.ontouchstart = null;
        try {
            const { overlay, plot } = createScatter([type]);
            const all: PlotEventData[] = [];
            plot.instance.events.on(type, data => { all.push(data); });
            const width = Number(overlay.getAttribute('width'));
            const height = Number(overlay.getAttribute('height'));
            const touchDrag = (from: [number, number], to: [number, number], last: 'touchend' | 'touchcancel') => {
                const rect = overlay.getBoundingClientRect();
                for (const [name, x, y] of [
                    ['touchstart', ...from], ['touchmove', ...to], [last, ...to],
                ] as const) {
                    const touch = new Touch({ identifier: 1, target: overlay, clientX: rect.left + x, clientY: rect.top + y });
                    const active = name === last ? [] : [touch];
                    overlay.dispatchEvent(new TouchEvent(name, {
                        bubbles: true, cancelable: true, view: window, touches: active, targetTouches: active, changedTouches: [touch],
                    }));
                }
            };

            touchDrag([2, 2], [width - 2, height - 2], 'touchcancel');
            expect(all.some(event => event.phase === 'brush' && event.selection.length > 0)).toBe(true);
            expect(all[all.length - 1].phase).toBe('end');
            expect(all[all.length - 1].selection).toEqual([]);
            expect(all[all.length - 1].extent).toBe(null);

            touchDrag([0, height / 2 + 5], [width / 2 - 30, height], 'touchend');
            const before = all[all.length - 1];
            expect(before.selection).toEqual([0]);
            all.length = 0;
            touchDrag([2, 2], [width - 2, height - 2], 'touchcancel');
            expect(all.filter(event => event.phase === 'end')).toHaveLength(1);
            expect(all[all.length - 1].selection).toEqual(before.selection);
            expect(all[all.length - 1].extent?.data).toEqual(before.extent?.data);
            expect(plot.instance.selection).toEqual(before.selection);
            plot.destroy();
        } finally {
            if (added) delete prototype.ontouchstart;
        }
    });
});
