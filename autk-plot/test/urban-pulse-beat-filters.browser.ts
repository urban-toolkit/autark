import { afterEach, describe, expect, it } from 'vitest';
import { initUi } from '../../usecases/src/urban-pulse/ui';
import type { InteractionSource, UrbanPulseApp, UrbanPulseStateSnapshot } from '../../usecases/src/urban-pulse/app';
import type { PulseRecord } from '../../usecases/src/urban-pulse/data';
import { searchSimilarPulses } from '../../usecases/src/urban-pulse/similarity';

let dispose: (() => void) | undefined;
let stylesheet: HTMLStyleElement | undefined;
afterEach(() => { dispose?.(); stylesheet?.remove(); document.body.replaceChildren(); });

describe('Urban Pulse beat controls', () => {
    it('starts empty, shows selected pulses and keeps filters independent of map search references', async () => {
        const [html, css] = await Promise.all([
            fetch('/usecases/src/urban-pulse/main.html').then(response => response.text()),
            fetch('/usecases/src/urban-pulse/main.css?direct').then(response => response.text()),
        ]);
        const page = new DOMParser().parseFromString(html, 'text/html');
        page.querySelectorAll('script, #loading-overlay').forEach(element => element.remove());
        document.body.replaceChildren(...[...page.body.children].map(element => document.importNode(element, true)));
        stylesheet = document.createElement('style');
        stylesheet.textContent = css;
        document.head.append(stylesheet);
        const pulses: PulseRecord[] = Array.from({ length: 8 }, (_, i) => ({
            id: `${i < 4 ? 'nyc' : 'sf'}:${i}`, datasetId: i < 4 ? 'nyc' : 'sf', sourceId: String(i),
            name: `Pulse ${i}`, lonLat: [0, 0], overallRank: 8 - i, rankByResolution: {},
            beats: {
                hour: {
                    fn: Array(24).fill(i / 8), maxTime: Array(24).fill(1), sigMaxTime: Array.from({ length: 24 }, (_, bin) => Number(i % 2 === 1 && bin % 2 === 0)),
                },
                dayOfWeek: { fn: Array(7).fill(i / 8), maxTime: Array(7).fill(1), sigMaxTime: Array(7).fill(0) },
                month: { fn: Array(12).fill(i / 8), maxTime: Array(12).fill(1), sigMaxTime: Array(12).fill(0) },
            },
        }));
        const state: UrbanPulseStateSnapshot = {
            resolution: 'hour', bin: 0, availableResolutions: ['hour'],
            heatmapConfig: { rows: 4, columns: 4, nearDistanceMeters: 100, smoothingSigma: 0, maxCountDomain: 10 },
            selectedPulseIds: new Set(), overviewPulseIds: new Set(), overviewFilterActive: false, similarityFilterActive: false,
            selectionSource: undefined, hoveredPulseId: undefined, searchReferenceIds: new Set(),
            useRawBeatValues: false, similarityResult: undefined, allPulses: pulses,
            datasetLabels: new Map([['nyc', 'NYC'], ['sf', 'SF']]), views: [],
        };
        let render!: (snapshot: UrbanPulseStateSnapshot) => void;
        const hoveredCalls: Array<[string | undefined, InteractionSource | undefined]> = [];
        const app = {
            subscribe(callback: typeof render) { render = callback; callback(state); return () => {}; },
            subscribeHover() { return () => {}; },
            setHoveredPulse(pulseId: string | undefined, source?: InteractionSource) { hoveredCalls.push([pulseId, source]); },
            setSelection(ids: string[], source: InteractionSource, brushActive?: boolean) {
                if (source.startsWith('rank:')) {
                    state.overviewPulseIds = new Set(ids);
                    state.overviewFilterActive = brushActive ?? ids.length > 0;
                    const references = pulses.filter(pulse => state.searchReferenceIds.has(pulse.id));
                    state.similarityResult = references.length ? searchSimilarPulses(references,
                        pulses.filter(pulse => !state.overviewFilterActive || state.overviewPulseIds.has(pulse.id))) : undefined;
                    state.similarityFilterActive = false;
                    state.selectedPulseIds = new Set(state.overviewPulseIds);
                } else if (source === 'similarity') {
                    state.similarityFilterActive = brushActive ?? ids.length > 0;
                    state.selectedPulseIds = state.similarityFilterActive
                        ? new Set(ids.filter(id => !state.overviewFilterActive || state.overviewPulseIds.has(id)))
                        : new Set(state.overviewFilterActive ? state.overviewPulseIds : []);
                } else state.selectedPulseIds = new Set(ids);
                state.selectionSource = source;
                render(state);
            },
        } as unknown as UrbanPulseApp;
        dispose = initUi(app);
        const count = () => document.querySelectorAll('#beatPlotHost .up-beat-row').length;
        expect(count()).toBe(0);
        expect(document.querySelector('#beatPlotHost')?.textContent).toBe('');
        state.selectedPulseIds = new Set(pulses.map(pulse => pulse.id));
        render(state);
        expect(count()).toBe(8); // No cap when all eight are explicitly selected.
        expect(document.querySelectorAll('#beatFilters button')).toHaveLength(24);
        expect(document.querySelector('#beatFilters button > span')?.textContent).toBe('1');
        expect(document.querySelector('#beatPlotHost')?.textContent).not.toContain('12a');
        expect(document.querySelector('#beatPlotHost')?.textContent).not.toContain('2a');
        const firstDot = () => document.querySelector<HTMLButtonElement>('#beatFilters button')!;
        expect(firstDot().getAttribute('aria-pressed')).toBe('false');
        firstDot().click();
        expect(firstDot().dataset.state).toBe('sig');
        expect(count()).toBe(4);
        firstDot().click();
        expect(firstDot().dataset.state).toBe('max');
        expect(count()).toBe(4);
        firstDot().click();
        expect(count()).toBe(0);
        expect(document.querySelector('#beatPlotHost')?.textContent).toContain('No selected pulses match');
        firstDot().click();
        expect(count()).toBe(8);
        state.selectedPulseIds = new Set([pulses[0].id, pulses[4].id]);
        render(state);
        expect(count()).toBe(2);

        // Hover triggers on the beat row container rather than individual circles.
        const firstBeatRow = document.querySelector<SVGElement>('#beatPlotHost .up-beat-row')!;
        const rowRect = firstBeatRow.getBoundingClientRect();
        document.getElementById('beatPlotHost')!.dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, clientX: rowRect.left + 10, clientY: rowRect.top + 10,
        }));
        expect(firstBeatRow.dataset.hovered).toBe('true');
        expect(hoveredCalls.at(-1)).toEqual([firstBeatRow.dataset.pulseId, 'beat']);
        document.getElementById('beatPlotHost')!.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
        expect(firstBeatRow.dataset.hovered).toBeUndefined();
        expect(hoveredCalls.at(-1)).toEqual([undefined, 'beat']);
        const type = document.querySelector<HTMLSelectElement>('#beatType')!;
        const controls = document.querySelector<HTMLElement>('.beats-controls')!;
        expect(controls.contains(type)).toBe(true);
        expect(controls.contains(document.querySelector('#clearBeatFilters'))).toBe(true);
        expect(controls.querySelector('label')?.textContent).toContain('Original values');
        expect(controls.contains(document.querySelector('#beatRawToggle'))).toBe(true);
        const bar = document.querySelector<HTMLElement>('.beats-toolbar')!.getBoundingClientRect();
        const group = controls.getBoundingClientRect();
        expect(Math.abs((group.left + group.right - bar.left - bar.right) / 2)).toBeLessThan(2);
        expect(type.nextElementSibling?.id).toBe('clearBeatFilters');
        expect(document.querySelectorAll('#clearBeatFilters')).toHaveLength(1);
        for (const beatType of ['significant', 'maxima', 'function']) {
            type.value = beatType;
            type.dispatchEvent(new Event('change'));
            const line = document.querySelector('#beatPlotHost .up-beat-backdrop path[stroke="#4b5563"]')!;
            const area = document.querySelector('#beatPlotHost .up-beat-backdrop path[fill-opacity="0.08"]')!;
            const linePath = line.getAttribute('d')!;
            expect(area.getAttribute('d')?.startsWith(linePath)).toBe(true);
            expect(linePath.includes('H')).toBe(beatType !== 'function');
        }
        state.searchReferenceIds = new Set([pulses[1].id, pulses[5].id]);
        state.similarityResult = searchSimilarPulses([pulses[1], pulses[5]], pulses);
        render(state);
        expect(document.querySelector<HTMLButtonElement>('[data-panel="similarityPanel"]')?.getAttribute('aria-selected')).toBe('true');
        expect(document.querySelector('#beatPlotHost .up-beat-pin')).toBeNull();
        expect(document.querySelector('#similarityPlotHost')?.textContent).toContain(pulses[1].id);
        expect(document.querySelector('#similarityPlotHost')?.textContent).toContain(pulses[5].id);
        expect(count()).toBe(2); // Similarity mode does not add unselected references or top matches.

        // Sorting selected beats by similarity / city groups by reference first.
        const beatSort = document.querySelector<HTMLSelectElement>('#beatSort')!;
        expect(controls.contains(beatSort)).toBe(true);
        state.selectedPulseIds = new Set(pulses.map(pulse => pulse.id));
        render(state);
        const rowIds = () => Array.from(document.querySelectorAll<SVGElement>('#beatPlotHost .up-beat-row'), el => el.dataset.pulseId);
        beatSort.value = 'same-city';
        beatSort.dispatchEvent(new Event('change'));
        expect(rowIds()[0]).toBe(pulses[1].id);
        beatSort.value = 'other-city';
        beatSort.dispatchEvent(new Event('change'));
        expect(rowIds()[0]).toBe(pulses[1].id);
        beatSort.value = 'rank';
        beatSort.dispatchEvent(new Event('change'));
        state.selectedPulseIds = new Set([pulses[0].id, pulses[4].id]);
        render(state);
        for (const [panelId, hostId] of [['similarityPanel', 'similarityPlotHost'], ['rankPanel', 'rankHostHour'], ['rankPanel', 'rankHostDay'], ['rankPanel', 'rankHostMonth']]) {
            document.querySelector<HTMLButtonElement>(`[data-panel="${panelId}"]`)!.click();
            const host = document.getElementById(hostId)!;
            const svg = host.querySelector('svg')!;
            const mark = host.querySelectorAll<SVGElement>('.autkMark')[2].getBoundingClientRect();
            const x = mark.left + mark.width / 2;
            const y = mark.top + mark.height / 2;
            host.querySelector('.autkBrush .overlay')!.dispatchEvent(new MouseEvent('mousedown', {
                bubbles: true, view: window, button: 0, buttons: 1, clientX: x - 8, clientY: y - 8,
            }));
            window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, view: window, buttons: 1, clientX: x + 8, clientY: y + 8 }));
            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, view: window, button: 0, clientX: x + 8, clientY: y + 8 }));
            const brush = host.querySelector('.autkBrush .selection')!;
            const bounds = ['x', 'y', 'width', 'height'].map(name => brush.getAttribute(name));
            expect(Number(bounds[2])).toBeGreaterThan(0);
            const selected = [...state.selectedPulseIds].sort();
            document.querySelector<HTMLButtonElement>('[data-panel="pulsesPanel"]')!.click();
            document.querySelector<HTMLButtonElement>(`[data-panel="${panelId}"]`)!.click();
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            expect(host.querySelector('svg')).toBe(svg);
            expect(['x', 'y', 'width', 'height'].map(name => host.querySelector('.autkBrush .selection')!.getAttribute(name))).toEqual(bounds);
            expect([...state.selectedPulseIds].sort()).toEqual(selected);
        }
        document.querySelector<HTMLButtonElement>('[data-panel="similarityPanel"]')!.click();
        state.selectedPulseIds.clear();
        render(state);
        expect(count()).toBe(0); // Map query references do not repopulate a cleared result selection.
        expect(document.querySelector('#beatPlotHost')?.textContent).toBe('');
        state.searchReferenceIds.clear();
        state.similarityResult = undefined;
        render(state);
        expect(document.querySelectorAll('#similarityPlotHost .autkMark')).toHaveLength(0);
        expect(document.querySelector('#similarityPlotHost svg')).not.toBeNull();
        expect(count()).toBe(0);
    });
});
