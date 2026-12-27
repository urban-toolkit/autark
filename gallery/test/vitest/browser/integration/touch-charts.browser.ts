import { expect, it } from 'vitest';
import { mountTouchCharts } from '../../../../src/autk-plot/touch-charts';

it('keeps the initiating rectangle and street labels after cancellation in a linked plot', () => {
    const host = document.body.appendChild(document.createElement('div'));
    host.className = 'autk-ui-root';
    host.style.width = '360px';
    const prototype = SVGElement.prototype as unknown as Record<string, unknown>;
    const added = !('ontouchstart' in prototype);
    if (added) prototype.ontouchstart = null;
    const dispose = mountTouchCharts(host, {
        type: 'FeatureCollection',
        features: [
            { autkId: 2 ** 40 + 73, streetNumber: 91, volume: 12, speed: 20, lanes: 1 },
            { autkId: 25, streetNumber: 2, volume: 39, speed: 28, lanes: 3 },
            { autkId: 0, streetNumber: 48, volume: 9, speed: 34, lanes: 2 },
        ].map(({ autkId, ...properties }) => ({ type: 'Feature', geometry: null, autkId, properties })),
    });
    try {
        const [scroll, brush, clear] = host.querySelectorAll('button');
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
        expect(output.textContent).toBe('No streets selected');
        brush.click();
        expect(brush.getAttribute('aria-pressed')).toBe('true');
        drag(scatter, 'touchend');
        expect(output.textContent).toBe('Street numbers · 48, 91');
        const width = rect.getBoundingClientRect().width;
        expect(width).toBeGreaterThan(0);
        drag(histogram, 'touchcancel');
        expect(output.textContent).toBe('Street numbers · 48, 91');
        expect(rect.getBoundingClientRect().width).toBe(width);
        scroll.click();
        expect(rect.getBoundingClientRect().width).toBe(width);
        clear.click();
        expect(rect.getBoundingClientRect().width).toBe(0);
        expect(output.textContent).toBe('No streets selected');
    } finally {
        dispose();
        host.remove();
        if (added) delete prototype.ontouchstart;
    }
    expect(host.childElementCount).toBe(0);
});
