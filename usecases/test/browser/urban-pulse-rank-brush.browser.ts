import { allocateFeatureId } from '@urban-toolkit/autk-core';
import { PulseIndex } from '../../src/urban-pulse/selection';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UrbanPulsePlots } from '../../src/urban-pulse/plot';
import type { PulseRecord } from '../../src/urban-pulse/data';
import type { PulseResolution } from '../../src/urban-pulse/config';

let plots: UrbanPulsePlots | undefined;
afterEach(() => { plots?.destroy(); document.body.replaceChildren(); });

describe('Urban Pulse rank brushes', () => {
    it('preserves each rank brush through layout renders, equivalent selections and hidden-tab resizing', async () => {
        const hosts = Object.fromEntries(['hour', 'dayOfWeek', 'month'].map(resolution => {
            const host = document.createElement('div');
            host.style.width = '400px';
            document.body.append(host);
            return [resolution, host];
        })) as Record<PulseResolution, HTMLElement>;
        const pulses: PulseRecord[] = Array.from({ length: 4 }, (_, i) => ({
            autkId: allocateFeatureId(), id: `nyc:${i}`, sourceId: String(i), datasetId: 'nyc', name: `Pulse ${i}`, lonLat: [0, 0],
            overallRank: i + 1, rankByResolution: { hour: [0, 0, i + 1], dayOfWeek: [0, 0, i + 1], month: [0, 0, i + 1] },
            beats: {},
        }));
        const labels = new Map([['nyc', 'NYC']]);
        let selected = new Set<string>();
        plots = new UrbanPulsePlots({ rankHosts: hosts, beatHost: document.createElement('div'), similarityHost: document.createElement('div') }, {
            onRankSelection: ids => { selected = new Set(ids); },
            onBeatClick: vi.fn(), onHover: vi.fn(), onSimilaritySelection: vi.fn(),
        }, new PulseIndex(pulses));
        plots.renderRankPlots(pulses, labels, selected);
        for (const resolution of ['hour', 'dayOfWeek', 'month'] as const) {
            const host = hosts[resolution];
            const svg = host.querySelector('svg');
            const mark = host.querySelectorAll<SVGElement>('.autkMark')[1].getBoundingClientRect();
            const x = mark.left + mark.width / 2;
            const y = mark.top + mark.height / 2;
            host.querySelector('.autkBrush .overlay')!.dispatchEvent(new MouseEvent('mousedown', {
                bubbles: true, view: window, button: 0, buttons: 1, clientX: x - 8, clientY: y - 8,
            }));
            window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, view: window, buttons: 1, clientX: x + 8, clientY: y + 8 }));
            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0, clientX: x + 8, clientY: y + 8 }));
            const brush = host.querySelector('.autkBrush .selection')!;
            const before = ['x', 'y', 'width', 'height'].map(name => brush.getAttribute(name));
            expect(Number(before[2])).toBeGreaterThan(0);
            expect([...selected]).toEqual(['nyc:1']);
            host.hidden = true;
            host.hidden = false;
            plots.renderRankPlots(pulses, labels, selected);
            // An equivalent external update must not erase this plot's local brush.
            plots.setOverviewSelection(selected, 'ui');
            // Downstream result selection/hover must not update or clear Rank Overview.
            plots.setSelection(new Set(['nyc:2']), 'similarity');
            plots.setHover('nyc:2', 'similarity');
            expect(host.querySelector('svg')).toBe(svg);
            expect(['x', 'y', 'width', 'height'].map(name => host.querySelector('.autkBrush .selection')!.getAttribute(name))).toEqual(before);
            host.hidden = true;
            host.style.width = '420px';
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            host.hidden = false;
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            const restored = host.querySelector<SVGRectElement>('.autkBrush .selection')!;
            expect(Number(restored.getAttribute('width'))).toBeGreaterThan(0);
            expect(getComputedStyle(restored).display).not.toBe('none');
            expect([...selected]).toEqual(['nyc:1']);
        }
    });
});
