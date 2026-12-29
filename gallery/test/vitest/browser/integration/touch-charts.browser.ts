import { expect, it } from 'vitest';
import { mountTouchCharts } from '../../../../src/autk-plot/touch-charts';

it('keeps the initiating rectangle and mean compactness after cancellation in a linked plot', () => {
    const host = document.body.appendChild(document.createElement('div'));
    host.className = 'autk-ui-root';
    host.style.width = '360px';
    const prototype = SVGElement.prototype as unknown as Record<string, unknown>;
    const added = !('ontouchstart' in prototype);
    if (added) prototype.ontouchstart = null;
    const dispose = mountTouchCharts(host, {
        type: 'FeatureCollection',
        features: [
            { autkId: 2 ** 40 + 73, ntaname: 'East Harlem (North)', nta2020: 'MN1102', shape_area: 26104503.6338, shape_leng: 38698.0510642 },
            { autkId: 25, ntaname: 'Central Park', nta2020: 'MN6491', shape_area: 38312378.2439, shape_leng: 32721.0971792 },
            { autkId: 0, ntaname: 'Chelsea-Hudson Yards', nta2020: 'MN0401', shape_area: 29671753.3197, shape_leng: 40095.236706 },
        ].map(({ autkId, ...properties }) => ({ type: 'Feature', geometry: null, autkId, properties })),
    });
    try {
        const [scroll, brush, , clear] = host.querySelectorAll('button');
        const [scatter, histogram] = host.querySelectorAll<SVGGElement>('.autkBrush');
        const output = host.querySelector('output')!;
        const rect = scatter.querySelector<SVGRectElement>('.selection')!;
        const drag = (group: SVGGElement, end: 'touchcancel' | 'touchend') => {
            const target = group.querySelector<SVGRectElement>('.overlay')!;
            const box = target.getBoundingClientRect();
            for (const [type, fraction] of [['touchstart', 0.02], ['touchmove', 0.79], [end, 0.79]] as const) {
                const touch = new Touch({ identifier: 1, target, clientX: box.left + box.width * fraction,
                    clientY: box.top + box.height * fraction });
                const active = type === end ? [] : [touch];
                target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, view: window,
                    touches: active, targetTouches: active, changedTouches: [touch] }));
            }
        };
        expect(host.querySelectorAll('.autk-panel')).toHaveLength(3);
        expect(scroll.getAttribute('aria-pressed')).toBe('true');
        drag(scatter, 'touchend');
        expect(output.textContent).toContain('0 of 3 selected');
        brush.click();
        expect(brush.getAttribute('aria-pressed')).toBe('true');
        drag(scatter, 'touchend');
        expect(output.textContent).toBe('2 of 3 selected Mean compactness 0.23');
        const width = rect.getBoundingClientRect().width;
        expect(width).toBeGreaterThan(0);
        drag(histogram, 'touchcancel');
        expect(output.textContent).toBe('2 of 3 selected Mean compactness 0.23');
        expect(rect.getBoundingClientRect().width).toBe(width);
        scroll.click();
        expect(rect.getBoundingClientRect().width).toBe(width);
        clear.click();
        expect(rect.getBoundingClientRect().width).toBe(0);
        expect(output.textContent).toContain('0 of 3 selected');
    } finally {
        dispose();
        host.remove();
        if (added) delete prototype.ontouchstart;
    }
    expect(host.childElementCount).toBe(0);
});
