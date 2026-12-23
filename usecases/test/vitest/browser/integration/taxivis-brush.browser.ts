import { expect, it, vi } from 'vitest';
import { disposePlots, drawHistogramAutk, drawScatterAutk } from '../../../../src/taxivis/autkplot';

it('restores TaxiVis scatter coordinates and inclusive histogram bins without publishing a new query', () => {
    const host = document.body.appendChild(document.createElement('div'));
    host.style.width = '456px';
    const onBrush = vi.fn();
    const rectangle = () => host.querySelector<SVGRectElement>('.autkBrush .selection')!;
    const fraction = (name: 'x' | 'y' | 'width' | 'height') => {
        const axis = name === 'x' || name === 'width' ? 'width' : 'height';
        return Number(rectangle().getAttribute(name)) / Number(host.querySelector('.autkBrush .overlay')!.getAttribute(axis));
    };
    try {
        const scatter = {
            series: [{ color: '#123456', points: [[20, 20], [50, 40]] as [number, number][] }],
            xMax: 100, yMax: 50, xLabel: 'Distance', yLabel: 'Fare', onBrush,
        };
        drawScatterAutk(host, { ...scatter, brush: null });
        drawScatterAutk(host, { ...scatter, brush: { x0: 10, x1: 60, y0: 10, y1: 30 } });
        expect(fraction('x')).toBeCloseTo(0.1);
        expect(fraction('y')).toBeCloseTo(0.4);
        expect(fraction('width')).toBeCloseTo(0.5);
        expect(fraction('height')).toBeCloseTo(0.4);
        drawHistogramAutk(host, {
            series: [{ color: '#123456', label: 'Trips', values: [[0, 0.4], [3, 0.6]] }],
            bins: 4, width: 10, label: 'Fare', brush: [2, 3], onBrush,
        });
        expect(fraction('x')).toBeCloseTo(0.5);
        expect(fraction('width')).toBeCloseTo(0.5);
        expect(onBrush).not.toHaveBeenCalled();
    } finally {
        disposePlots(host);
        host.remove();
    }
});
