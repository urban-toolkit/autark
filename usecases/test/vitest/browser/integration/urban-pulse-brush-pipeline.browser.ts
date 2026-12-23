import { bindPulseLayout } from '../../../../src/pulse/layout';
import { allocateFeatureId, type AutkId } from '@urban-toolkit/autk-core';
import { PulseIndex } from '../../../../src/pulse/selection';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UrbanPulseApp } from '../../../../src/pulse/app';
import { initUi } from '../../../../src/pulse/ui';
import type { PulseRecord } from '../../../../src/pulse/data';

let dispose: (() => void) | undefined;
let stylesheet: HTMLStyleElement | undefined;
afterEach(() => { dispose?.(); stylesheet?.remove(); document.body.replaceChildren(); });

function brush(host: HTMLElement, start: [number, number], end: [number, number]): void {
    const overlay = host.querySelector<SVGRectElement>('.autkBrush .overlay')!;
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, view: window, button: 0, buttons: 1, clientX: start[0], clientY: start[1] }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, view: window, buttons: 1, clientX: end[0], clientY: end[1] }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0, clientX: end[0], clientY: end[1] }));
}

describe('Urban Pulse one-way brush pipeline', () => {
    it('uses the overview then similarity brush for both beat rows and map markers without changing the overview brush', async () => {
        const [html, css] = await Promise.all([
            fetch('/usecases/src/pulse/main.html').then(response => response.text()),
            fetch('/usecases/src/pulse/main.css?direct').then(response => response.text()),
        ]);
        const page = new DOMParser().parseFromString(html, 'text/html');
        page.querySelectorAll('script, #loading-overlay').forEach(element => element.remove());
        document.body.replaceChildren(...[...page.body.children].map(element => document.importNode(element, true)));
        stylesheet = document.createElement('style');
        stylesheet.textContent = css;
        document.head.append(stylesheet);
        const pulses: PulseRecord[] = Array.from({ length: 6 }, (_, index) => ({
            autkId: (400 + index * 7) as AutkId, id: `${index < 3 ? 'nyc' : 'sf'}:${index}`, datasetId: index < 3 ? 'nyc' : 'sf', sourceId: String(index),
            name: `Pulse ${index}`, lonLat: index === 0 ? [0, 0] : [10 + index, 10], overallRank: index + 1,
            rankByResolution: { hour: [0, 0, index + 1] },
            beats: { hour: { fn: Array(24).fill(index / 10), maxTime: Array(24).fill(1), sigMaxTime: Array(24).fill(0) } },
        }));
        const views = ['nyc', 'sf'].map(id => {
            const cityPulses = pulses.filter(pulse => pulse.datasetId === id);
            return {
                dataset: { id, label: id.toUpperCase(), shortLabel: id.toUpperCase(), timeZone: 'UTC', coverage: { resolutions: ['hour'] } },
                pulses: cityPulses,
                map: { setVisiblePulses: vi.fn(), setHover: vi.fn(), hasBasemap: () => false },
                overlay: { available: false, visible: false, busy: false, stale: false, requestedBin: { resolution: 'hour', bin: 0 } },
            };
        });
        const app = new UrbanPulseApp();
        Object.assign(app, { views, manifest: { heatmap: { maxCountDomain: 10 } }, pulseIndex: new PulseIndex(pulses) });
        const layout = bindPulseLayout(document.getElementById('app')!);
        layout.inspector.expand();
        const disposeUi = initUi(app, layout.inspector);
        dispose = () => { disposeUi(); layout.dispose(); };
        const rankHost = document.getElementById('rankHostHour')!;
        const marks = [...rankHost.querySelectorAll<SVGElement>('.autkMark')].map(mark => mark.getBoundingClientRect());
        const center = (box: DOMRect): [number, number] => [box.left + box.width / 2, box.top + box.height / 2];
        const a = center(marks[1]);
        const b = center(marks[4]);
        brush(rankHost, [Math.min(a[0], b[0]) - 5, Math.min(a[1], b[1]) - 5], [Math.max(a[0], b[0]) + 5, Math.max(a[1], b[1]) + 5]);
        expect([...app.getSnapshot().selectedPulseIds].sort()).toEqual(pulses.slice(1, 5).map(pulse => pulse.id).sort());
        expect(document.querySelectorAll('#beatPlotHost .up-beat-row')).toHaveLength(4);
        const rankBrush = rankHost.querySelector<SVGRectElement>('.autkBrush .selection')!;
        const originalRankBounds = ['x', 'y', 'width', 'height'].map(name => rankBrush.getAttribute(name));
        layout.inspector.collapse();
        expect(layout.inspector.isCollapsed()).toBe(true);
        const region: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]];
        (app as unknown as { handleRegionsChanged(datasetId: string, rings: [number, number][][]): void }).handleRegionsChanged('nyc', [region]);
        expect(layout.inspector.isCollapsed()).toBe(false);
        const similarityHost = document.getElementById('similarityPlotHost')!;
        expect(document.querySelector<HTMLButtonElement>('[role="tab"][aria-controls="similarityPanel"]')?.getAttribute('aria-selected')).toBe('true');
        // Four overview candidates and the map reference; reference is outside the overview filter.
        expect(similarityHost.querySelectorAll('.autkMark')).toHaveLength(5);
        const target = center(similarityHost.querySelectorAll<SVGElement>('.autkMark')[1].getBoundingClientRect());
        brush(similarityHost, [target[0] - 4, target[1] - 4], [target[0] + 4, target[1] + 4]);
        let state = app.getSnapshot();
        expect(state.overviewPulseIds.size).toBe(4);
        expect(state.similarityFilterActive).toBe(true);
        expect(state.selectedPulseIds.size).toBeGreaterThan(0);
        expect(state.selectedPulseIds.size).toBeLessThan(4);
        const visibleIds = new Set(views.flatMap(view => {
            const ids = view.map.setVisiblePulses.mock.lastCall?.[0] as number[];
            return view.pulses.filter(pulse => ids.includes(pulse.autkId)).map(pulse => pulse.id);
        }));
        expect([...visibleIds].sort()).toEqual([...state.selectedPulseIds].sort());
        expect(document.querySelectorAll('#beatPlotHost .up-beat-row')).toHaveLength(state.selectedPulseIds.size);
        document.querySelector<HTMLButtonElement>('[role="tab"][aria-controls="rankPanel"]')!.click();
        expect(['x', 'y', 'width', 'height'].map(name => rankBrush.getAttribute(name))).toEqual(originalRankBounds);
        document.querySelector<HTMLButtonElement>('[role="tab"][aria-controls="similarityPanel"]')!.click();
        const overlay = similarityHost.querySelector<SVGRectElement>('.autkBrush .overlay')!.getBoundingClientRect();
        brush(similarityHost, [overlay.left + 2, overlay.top + 2], [overlay.left + 2, overlay.top + 2]);
        state = app.getSnapshot();
        expect(state.similarityFilterActive).toBe(false);
        expect([...state.selectedPulseIds].sort()).toEqual([...state.overviewPulseIds].sort());
        expect(document.querySelectorAll('#beatPlotHost .up-beat-row')).toHaveLength(4);
        document.querySelector<HTMLButtonElement>('[role="tab"][aria-controls="rankPanel"]')!.click();
        expect(['x', 'y', 'width', 'height'].map(name => rankBrush.getAttribute(name))).toEqual(originalRankBounds);
        await Promise.resolve();
        const params = new URLSearchParams(location.hash.slice(1));
        expect(params.get('ranked')?.split(',').sort()).toEqual([...state.overviewPulseIds].sort());
        expect(params.has('rankBox')).toBe(true);
        history.replaceState(null, '', location.pathname);
        window.dispatchEvent(new PopStateEvent('popstate'));
        params.set('tab', 'pulses');
        history.replaceState(null, '', `#${params}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
        expect([...app.getSnapshot().selectedPulseIds].sort()).toEqual([...state.overviewPulseIds].sort());
        expect(document.querySelector<HTMLButtonElement>('[role="tab"][aria-controls="pulsesPanel"]')?.getAttribute('aria-selected')).toBe('true');
        document.querySelector('#pulsesTab')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        expect(document.querySelector('#rankTab')?.getAttribute('aria-selected')).toBe('true');
        const restored = rankHost.querySelector<SVGRectElement>('.autkBrush .selection')!;
        ['x', 'y', 'width', 'height'].forEach((attribute, index) =>
            expect(Number(restored.getAttribute(attribute)), attribute).toBeCloseTo(Number(originalRankBounds[index])),
        );

        // Reopen the saved URL with a different input order and a fresh set of session IDs.
        dispose();
        document.body.replaceChildren(...[...page.body.children].map(element => document.importNode(element, true)));
        const fresh = [...pulses].reverse().map(pulse => ({ ...pulse, autkId: allocateFeatureId() }));
        const reopened = new UrbanPulseApp();
        const freshViews = views.map(view => ({
            ...view, pulses: fresh.filter(pulse => pulse.datasetId === view.dataset.id),
            map: { setVisiblePulses: vi.fn(), setHover: vi.fn(), hasBasemap: () => false },
        }));
        Object.assign(reopened, { views: freshViews, manifest: { heatmap: { maxCountDomain: 10 } }, pulseIndex: new PulseIndex(fresh) });
        history.replaceState(null, '', `#${params}`);
        const nextLayout = bindPulseLayout(document.getElementById('app')!);
        const disposeReopened = initUi(reopened, nextLayout.inspector);
        dispose = () => { disposeReopened(); nextLayout.dispose(); };
        expect([...reopened.getSnapshot().selectedPulseIds].sort()).toEqual([...state.overviewPulseIds].sort());
        for (const view of freshViews) {
            const expected = view.pulses.filter(pulse => state.overviewPulseIds.has(pulse.id));
            expect(view.map.setVisiblePulses).toHaveBeenLastCalledWith(expected.map(pulse => pulse.autkId));
        }
        reopened.setHoveredPulse(fresh[0].id);
        const historyLength = history.length;
        params.set('ranked', `nyc:missing,${fresh[0].id}`);
        history.replaceState(null, '', `#${params}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
        expect([...reopened.getSnapshot().overviewPulseIds]).toEqual([fresh[0].id]);
        expect(history.length).toBe(historyLength);
        reopened.setHoveredPulse(fresh[0].id);
        params.set('ranked', 'nyc:missing');
        history.replaceState(null, '', `#${params}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        await Promise.resolve();
        expect(reopened.getSnapshot().overviewFilterActive).toBe(false);
        expect(reopened.getSnapshot().selectedPulseIds.size).toBe(0);
        expect(reopened.getSnapshot().hoveredPulseId).toBeUndefined();
        expect(history.length).toBe(historyLength);
        params.set('ranked', '');
        history.replaceState(null, '', `#${params}`);
        window.dispatchEvent(new PopStateEvent('popstate'));
        expect(reopened.getSnapshot().overviewFilterActive).toBe(true);
    });
});
