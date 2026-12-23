import * as d3 from 'd3';
import { createScatter } from '../../../fixtures/scatter-brush';
import { describe, expect, it } from 'vitest';

import { PlotEvent, PlotStyle } from '../../../../src';
import type { PlotEventData } from '../../../../src';

const hex = (color: string) => d3.color(color)?.formatHex() ?? '';

describe('A brush overlay over the marks', () => {
    it('still reports hover and click for the mark under the pointer', () => {
        const { div, plot, overlay } = createScatter([PlotEvent.BRUSH, PlotEvent.CLICK, PlotEvent.HOVER]);
        const events: Array<{ type: string; data: PlotEventData }> = [];
        plot.events.on(PlotEvent.HOVER, data => events.push({ type: 'hover', data }));
        plot.events.on(PlotEvent.CLICK, data => events.push({ type: 'click', data }));

        const mark = div.querySelector<SVGElement>('circle.autkMark')!;
        const box = mark.getBoundingClientRect();
        const x = box.left + box.width / 2;
        const y = box.top + box.height / 2;
        expect(overlay).not.toBeNull();

        overlay.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
        expect(hex(mark.style.fill)).toBe(hex(PlotStyle.hover));
        expect(events.at(-1)?.type).toBe('hover');
        expect(events.at(-1)?.data.selection).toEqual([0]);

        overlay.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y }));
        overlay.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
        expect(events.at(-1)?.type).toBe('click');
        expect(plot.selection).toEqual([0]);

        div.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
        expect(hex(mark.style.fill)).not.toBe(hex(PlotStyle.hover));
        expect(events.at(-1)?.data.selection).toEqual([]);
    });
});
