import type { FeatureCollection } from 'geojson';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { AutkPlot } from '../../../../src';
import type { UnifiedPlotConfig } from '../../../../src';

const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: ['Left', 'Right'].map((side, i) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] },
        properties: { side, depth: [0.1 + i, 0.5 + i, 0.2 + i] },
    })),
};

function draw(overrides: Partial<UnifiedPlotConfig>) {
    const host = document.body.appendChild(document.createElement('div'));
    const plot = new AutkPlot(host, {
        type: 'linechart', collection, attributes: { axis: ['depth'], series: 'side' },
        transform: { preset: 'reduce-series' }, width: 320, height: 180, ...overrides,
    } as UnifiedPlotConfig);
    onTestFinished(() => plot.destroy());
    return host;
}

afterEach(() => document.body.replaceChildren());

describe('Titles and series legends', () => {
    it('draws no title for an empty one, and a default one for a missing one', () => {
        expect(draw({ labels: { title: '' } }).querySelector('.plot-title')).toBeNull();
        expect(draw({}).querySelector('.plot-title')?.textContent).toBe('Series');
    });

    it('grows a low top margin so the title clears the series legend', () => {
        const host = draw({ labels: { title: 'Depth over time' }, margins: { top: 20, right: 10, bottom: 30, left: 40 } });
        const title = host.querySelector<SVGGraphicsElement>('.plot-title')!.getBoundingClientRect();
        const entries = Array.from(host.querySelectorAll<SVGGraphicsElement>('.autk-series-legend .autk-legend'));
        expect(entries).toHaveLength(2);
        for (const entry of entries) expect(entry.getBoundingClientRect().top).toBeGreaterThanOrEqual(title.bottom);
    });

    it.each([60, 70, 80])('keeps a positive drawing area and an accessible title at height %i', height => {
        const host = draw({ height, labels: { title: 'Depth' }, margins: { top: 20, right: 10, bottom: 30, left: 40 } });
        expect(host.querySelector('svg > title')?.textContent).toBe('Depth');
        expect(host.querySelector('.plot-title')).toBeNull();
        expect(host.querySelectorAll('.autk-series-legend .autk-legend')).toHaveLength(2);
        expect(Number(host.querySelector('.autkClear')!.getAttribute('height'))).toBeGreaterThanOrEqual((height - 50) / 2);
        for (const rect of host.querySelectorAll('rect')) {
            expect(Number(rect.getAttribute('height'))).toBeGreaterThanOrEqual(0);
        }
    });

    it('keeps a top margin that already holds both', () => {
        const host = draw({ labels: { title: 'Depth over time' }, margins: { top: 60, right: 10, bottom: 30, left: 40 } });
        const marks = host.querySelector<SVGGElement>('.autkMarksGroup')!;
        expect(marks.getAttribute('transform')).toContain(', 60)');
    });
});
