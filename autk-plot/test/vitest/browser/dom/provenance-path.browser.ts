import { describe, expect, test } from 'vitest';

import { AutkPlot } from '../../../../src';
import { renderProvenancePathView } from '../../../../src/provenance/path-view';
import type { ProvenancePathViewState } from '../../../../src/provenance/path-view';

const payload = '<img src=x onerror="this.dataset.executed=1">';

describe('safe provenance path rendering', () => {
    test.each(['treemap', 'sunburst', 'stackedbar'] as const)('%s displays a dataset column name as literal text', (type) => {
        const host = document.createElement('div');
        document.body.append(host);
        const plot = new AutkPlot(host, {
            type,
            collection: { type: 'FeatureCollection', features: [
                { type: 'Feature', geometry: null, properties: { [payload]: 'group', category: 'one' } },
            ] },
            attributes: { axis: [payload, 'category'] },
            transform: { preset: 'hierarchy' },
            provenance: { path: 'open' },
        });
        try {
            plot.instance.setSelection([plot.getFeatureIds()[0]]);
            const panel = host.querySelector('.autk-provenance')!;
            expect(panel.textContent).toContain(payload);
            expect(panel.querySelectorAll('img')).toHaveLength(0);
            expect(panel.querySelector('strong sub')!.textContent).toBe('0');
        } finally {
            plot.destroy();
            host.remove();
        }
    });

    test('treats custom stage names, labels, and relation sources as text across updates', () => {
        const host = document.createElement('div');
        const state: ProvenancePathViewState = {
            open: true, direction: 'direct', width: 400,
            path: [
                { stage: payload, label: payload, ids: ['row:0'] },
                { stage: 'M', label: 'marks', ids: ['mark:0'] },
            ],
            cardinalities: new Map([[`${payload}suffix+D1→M`, 'N:1']]),
            parts: [], notes: [], onToggle: () => {},
        };
        renderProvenancePathView(host, state);
        const stages = host.querySelectorAll('.autk-provenance-stage');
        expect(stages[0].querySelector('strong')!.textContent).toBe(payload);
        expect(stages[0].querySelector('span')!.textContent).toBe(`${payload} 1`);
        expect(host.querySelector('.autk-provenance-step')!.textContent).toContain(payload);
        expect(host.querySelectorAll('img')).toHaveLength(0);

        state.path[0].stage = 'D12';
        renderProvenancePathView(host, state);
        expect(host.querySelector('strong')!.textContent).toBe('D12');
        expect(host.querySelector('strong sub')!.textContent).toBe('12');
        expect(host.querySelectorAll('.autk-provenance-toggle svg')).toHaveLength(1);
        expect(host.querySelectorAll('.autk-provenance-toggle svg path')).toHaveLength(5);
        expect(host.querySelectorAll('.autk-provenance-stage strong')).toHaveLength(2);
        expect(host.querySelector<HTMLSpanElement>('.autk-provenance-step span:last-child')!.style.fontSize).toBe('10px');
        expect(host.querySelectorAll('img')).toHaveLength(0);
    });
});
