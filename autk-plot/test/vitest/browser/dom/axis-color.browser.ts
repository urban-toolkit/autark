import { expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent } from '../../../../src';

it('reports the activated field once, including when clearing color on identically labeled axes', () => {
    const collection: FeatureCollection = { type: 'FeatureCollection', features: [
        { a: 1, b: 2 }, { a: 3, b: 4 },
    ].map(properties => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties })) };
    const host = document.body.appendChild(document.createElement('div'));
    const plot = new AutkPlot(host, {
        type: 'parallel-coordinates', collection, attributes: { axis: ['a', 'b'] },
        labels: { axis: ['Value', 'Value'] }, events: [PlotEvent.STYLE_CHANGE],
    });
    try {
        const selection = [plot.getFeatureIds()[1]];
        plot.setSelection(selection);
        const events: unknown[] = [];
        plot.events.on(PlotEvent.STYLE_CHANGE, event => { events.push(event); });
        const axes = host.querySelectorAll('[role="button"]');
        axes[1].dispatchEvent(new MouseEvent('click'));
        axes[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true }));
        axes[1].dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
        expect(events).toEqual([
            { selection, dimension: 'b', changes: { colorAttribute: 'b' }, input: 'pointer' },
            { selection, dimension: 'b', changes: { colorAttribute: null }, input: 'keyboard' },
        ]);
        expect(plot.selection).toEqual(selection);
    } finally {
        plot.destroy();
        host.remove();
    }
});

it('applies a linked scale and field in place without emitting, moving a brush or losing focus', () => {
    const collection: FeatureCollection<null> = { type: 'FeatureCollection', features: [
        { a: 1, b: 2 }, { a: 3, b: 4 },
    ].map(properties => ({ type: 'Feature', geometry: null, properties })) };
    const host = document.body.appendChild(document.createElement('div'));
    const plot = new AutkPlot(host, {
        type: 'parallel-coordinates', collection, attributes: { axis: ['a', 'b'], color: 'a' },
        events: [PlotEvent.STYLE_CHANGE, PlotEvent.BRUSH_Y],
    });
    try {
        const events: unknown[] = [];
        plot.events.on(PlotEvent.STYLE_CHANGE, event => { events.push(event); });
        plot.setBrushExtent({ pixels: { y: [0, 100] }, dimension: 'a' });
        const selection = plot.selection;
        expect(selection).toHaveLength(1);
        const brush = host.querySelector('[autkBrushId="a"] .selection')!;
        const axis = host.querySelector<SVGElement>('[data-autk-axis="b"]')!;
        axis.focus();
        plot.updateStyle({ colorAttribute: 'b' });
        plot.updateStyle({ colorMap: {
            type: 'sequential', colors: ['#0000ff', '#00ff00'],
            domainSpec: { type: ColorMapDomainStrategy.USER, params: [2, 4] },
        } });
        expect(getComputedStyle(host.querySelector('.autkMark')!).stroke).toBe('rgb(0, 0, 255)');
        expect(axis.getAttribute('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(axis);
        expect(plot.selection).toEqual(selection);
        expect(brush.isConnected).toBe(true);
        expect(brush.getAttribute('height')).toBe('100');
        expect(() => plot.updateStyle({ colorAttribute: 'missing' })).toThrow(/missing/);
        expect(events).toEqual([]);
        axis.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
        expect(events).toEqual([{ selection, changes: { colorAttribute: null }, dimension: 'b', input: 'keyboard' }]);
        plot.updateStyle({ colorAttribute: 'a' });
        plot.updateStyle({ colorAttribute: null });
        plot.draw();
        expect(host.querySelector('[aria-pressed="true"]')).toBeNull();
        expect(events).toHaveLength(1);
    } finally {
        plot.destroy();
        host.remove();
    }
});
