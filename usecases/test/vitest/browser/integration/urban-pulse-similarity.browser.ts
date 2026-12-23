import { allocateFeatureId } from '@urban-toolkit/autk-core';
import { PulseIndex } from '../../../../src/pulse/selection';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UrbanPulsePlots } from '../../../../src/pulse/plot';
import type { PulseRecord } from '../../../../src/pulse/data';

let plots: UrbanPulsePlots | undefined;
afterEach(() => { plots?.destroy(); document.body.replaceChildren(); });

describe('Urban Pulse map-reference similarity', () => {
    it('keeps empty axes visible before a map query and after clearing it', () => {
        const host = document.createElement('div');
        host.style.width = '700px';
        document.body.append(host);
        const onSimilaritySelection = vi.fn();
        const reference: PulseRecord = {
            autkId: allocateFeatureId(), id: 'sf:1', datasetId: 'sf', sourceId: '1', name: 'Test Park', lonLat: [0, 0], overallRank: 1,
            rankByResolution: {}, beats: {},
        };
        const candidate = { ...reference, autkId: allocateFeatureId(), id: 'nyc:2', datasetId: 'nyc', name: 'Match' };
        plots = new UrbanPulsePlots({
            beatHost: document.createElement('div'), similarityHost: host,
            rankHosts: { hour: document.createElement('div'), dayOfWeek: document.createElement('div'), month: document.createElement('div') },
        }, { onBeatClick: vi.fn(), onHover: vi.fn(), onRankSelection: vi.fn(), onSimilaritySelection }, new PulseIndex([reference, candidate]));
        plots.renderSimilarityPlot(undefined, new Set());
        expect(host.querySelector('svg')).not.toBeNull();
        expect(host.textContent).toContain('Beat distance (Euclidean)');
        expect(host.textContent).toContain('Reference pulse ID');
        for (const text of host.querySelectorAll<SVGTextElement>('svg text')) {
            expect(getComputedStyle(text).fill).not.toBe('none');
        }
        expect(host.querySelectorAll('.autkMark')).toHaveLength(0);
        plots.renderSimilarityPlot({
            references: [reference], matches: [{ pulse: candidate, referenceId: reference.id, distance: 0.5, matchOrder: 1, comparedResolutions: [], comparedBinCount: 0 }],
            incomparableCount: 0, comparedResolutions: [], comparedBinCount: 0,
        }, new Set());
        expect(host.querySelectorAll('.autkMark')).toHaveLength(2);
        const source = host.querySelectorAll<SVGCircleElement>('.autkMark')[1];
        expect(source.getAttribute('cx')).toBe('0');
        expect(source.getAttribute('stroke')).toBe('#3c3c43');
        expect(source.querySelector('title')?.textContent).toContain(reference.name);
        expect(host.textContent).toContain(reference.id);
        const svgBounds = host.querySelector('svg')!.getBoundingClientRect();
        for (const text of host.querySelectorAll<SVGTextElement>('svg text')) {
            if (!text.textContent?.trim()) continue;
            expect(getComputedStyle(text).fill).not.toBe('none');
            const bounds = text.getBoundingClientRect();
            expect(bounds.width).toBeGreaterThan(0);
            expect(bounds.left).toBeGreaterThanOrEqual(svgBounds.left);
            expect(bounds.bottom).toBeLessThanOrEqual(svgBounds.bottom);
        }
        const overlay = host.querySelector<SVGRectElement>('.autkBrush .overlay')!;
        expect(overlay).not.toBeNull();
        const point = host.querySelector<SVGElement>('.autkMark')!;
        const originalColor = getComputedStyle(point).fill;
        const mark = point.getBoundingClientRect();
        const x = mark.left + mark.width / 2;
        const y = mark.top + mark.height / 2;
        overlay.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true, view: window, button: 0, buttons: 1, clientX: x - 10, clientY: y - 10,
        }));
        window.dispatchEvent(new MouseEvent('mousemove', {
            bubbles: true, view: window, buttons: 1, clientX: x + 10, clientY: y + 10,
        }));
        window.dispatchEvent(new MouseEvent('mouseup', {
            bubbles: true, view: window, button: 0, clientX: x + 10, clientY: y + 10,
        }));
        const lastCall = onSimilaritySelection.mock.calls.at(-1);
        expect(lastCall?.[0]).toEqual([candidate.id]);
        expect(lastCall?.[1]).toBe(true);
        expect(Array.isArray(lastCall?.[2]?.pixels?.x)).toBe(true);
        expect(Array.isArray(lastCall?.[2]?.pixels?.y)).toBe(true);
        expect(getComputedStyle(point).fill).toBe(originalColor);
        plots.setSelection(new Set([candidate.id]), 'rank:hour');
        expect(getComputedStyle(point).fill).toBe(originalColor);
        plots.renderSimilarityPlot(undefined, new Set());
        expect(host.querySelector('svg')).not.toBeNull();
        expect(host.querySelectorAll('.autkMark')).toHaveLength(0);
    });

    it('shows beats without reference-pin controls', () => {
        const host = document.createElement('div');
        host.style.width = '700px';
        document.body.append(host);
        const onBeatClick = vi.fn();
        const pulse: PulseRecord = {
            autkId: allocateFeatureId(), id: 'sf:1', datasetId: 'sf', sourceId: '1', name: 'Test Park', lonLat: [0, 0], overallRank: 1,
            rankByResolution: {}, beats: { dayOfWeek: {
                fn: Array(7).fill(0.5), maxTime: Array(7).fill(1), sigMaxTime: Array(7).fill(0),
            } },
        };
        plots = new UrbanPulsePlots({
            beatHost: host, similarityHost: document.createElement('div'),
            rankHosts: { hour: document.createElement('div'), dayOfWeek: document.createElement('div'), month: document.createElement('div') },
        }, { onBeatClick, onHover: vi.fn(), onRankSelection: vi.fn(), onSimilaritySelection: vi.fn() }, new PulseIndex([pulse]));
        plots.renderBeatPlot([pulse], 'dayOfWeek', 0, { useRawValues: false, searchReferenceIds: new Set([pulse.id]) });
        expect(host.querySelector('.up-beat-row')?.getAttribute('data-pulse-id')).toBe(pulse.id);
        expect(host.querySelector('.up-beat-pin')).toBeNull();
        expect(host.querySelector('[role="button"]')).toBeNull();
        expect(host.textContent).toContain('Reference');
    });
});
