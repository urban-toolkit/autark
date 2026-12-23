import { afterEach, expect, it } from 'vitest';
import type { FeatureCollection } from 'geojson';
import { AutkPlot } from '../../../../src';

afterEach(() => document.body.replaceChildren());

it('keeps missing parallel-coordinate values as gaps instead of plotting them at zero', () => {
    const collection: FeatureCollection = { type: 'FeatureCollection', features: [
        { a: 10, imported: null, b: 10 }, { a: 20, imported: 10, b: 20 }, { a: 30, imported: 30, b: 30 },
    ].map(properties => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] }, properties })) };
    const host = document.body.appendChild(document.createElement('div'));
    new AutkPlot(host, { type: 'parallel-coordinates', collection, attributes: { axis: ['a', 'imported', 'b'], color: 'imported' } });
    const marks = host.querySelectorAll('.autkMark');
    expect(marks).toHaveLength(3);
    expect(marks[0].getAttribute('d')).not.toContain('L');
    expect(marks[0].textContent).toContain('imported: No data');
    expect(marks[1].getAttribute('d')).toContain('L');
    const ticks = Array.from(host.querySelectorAll('[autkBrushId="imported"] .tick text'), node => node.textContent);
    expect(ticks[0]).toBe('10');
    expect(marks[0].getAttribute('d')).not.toContain('NaN');
});
