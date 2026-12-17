import { allocateFeatureId } from '@urban-toolkit/autk-core';
import { PulseIndex } from '../../src/urban-pulse/selection';
import { afterEach, describe, expect, it } from 'vitest';
import { initUi } from '../../src/urban-pulse/ui';
import type { InteractionSource, UrbanPulseApp, UrbanPulseStateSnapshot } from '../../src/urban-pulse/app';
import { DEFAULT_BIN_BY_RESOLUTION } from '../../src/urban-pulse/config';
import type { PulseRecord } from '../../src/urban-pulse/data';
import { searchSimilarPulses } from '../../src/urban-pulse/similarity';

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
            autkId: allocateFeatureId(), id: `${i < 4 ? 'nyc' : 'sf'}:${i}`, datasetId: i < 4 ? 'nyc' : 'sf', sourceId: String(i),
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
            resolution: 'hour', bin: 0, availableResolutions: ['hour', 'dayOfWeek', 'month'],
            heatmapConfig: { rows: 4, columns: 4, nearDistanceMeters: 100, smoothingSigma: 0, maxCountDomain: 10 },
            selectedPulseIds: new Set(), overviewPulseIds: new Set(), overviewFilterActive: false, similarityFilterActive: false,
            selectionSource: undefined, hoveredPulseId: undefined, searchReferenceIds: new Set(),
            useRawBeatValues: false, similarityResult: undefined, allPulses: pulses,
            datasetLabels: new Map([['nyc', 'NYC'], ['sf', 'SF']]), views: [],
        };
        let render: (snapshot: UrbanPulseStateSnapshot) => void = () => {};
        const hoveredCalls: Array<[string | undefined, InteractionSource | undefined]> = [];
        const app = {
            pulseIndex: new PulseIndex(pulses),
            getSnapshot: () => state,
            setUseRawBeatValues() {},
            setSimilarityCityScope() {},
            subscribe(callback: typeof render) { render = callback; callback(state); return () => {}; },
            subscribeHover() { return () => {}; },
            setResolution(resolution: UrbanPulseStateSnapshot['resolution']) {
                state.resolution = resolution;
                state.bin = DEFAULT_BIN_BY_RESOLUTION[resolution];
                render(state);
            },
            setBin(bin: number) { state.bin = bin; render(state); },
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
        expect(document.querySelector('.beat-timeline')).toBeNull();
        const periods = document.querySelector<HTMLElement>('.beats-card .beat-periods')!;
        const periodButtons = () => periods.querySelectorAll<HTMLButtonElement>('.beat-bin');
        const resolutionButton = (res: PulseResolution) =>
            document.querySelector<HTMLButtonElement>(`.trio-col-head[data-resolution="${res}"]`)!;
        expect(resolutionButton('hour').getAttribute('aria-pressed')).toBe('true');
        expect(document.querySelector('.explorer-card .monitor-toolbar h2')?.textContent).toBe('Pulse Monitor');
        expect(document.querySelector('.map-density-legend')).toBeNull();
        const hourPlot = document.querySelector('#rankHostHour svg');
        const rankTab = document.querySelector<HTMLButtonElement>('#rankTab')!;
        rankTab.focus();
        rankTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
        expect(document.activeElement?.id).toBe('similarityTab');
        expect(document.querySelector('#monitorGuide')?.textContent).toContain('set references');
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
        expect(document.activeElement?.id).toBe('rankTab');
        resolutionButton('dayOfWeek').click();
        expect(periodButtons()).toHaveLength(7);
        expect(periods.querySelector('.beat-bin[aria-pressed="true"]')?.textContent).toBe('Thu');
        const friday = periodButtons()[4];
        friday.focus();
        friday.click();
        render(state);
        expect(state.bin).toBe(4);
        expect(friday.getAttribute('aria-pressed')).toBe('true');
        expect(document.activeElement).toBe(friday);
        expect(document.querySelector('#rankHostHour svg')).toBe(hourPlot);
        resolutionButton('month').click();
        expect(periods.querySelector('.beat-bin[aria-pressed="true"]')?.textContent).toBe('Jun');
        resolutionButton('hour').click();
        expect(periods.querySelector('.beat-bin[aria-pressed="true"]')?.textContent).toBe('12');
        expect(periodButtons()[1].textContent).toBe('2');
        expect(periodButtons()[1].getAttribute('aria-label')).toContain('01:00');
        periodButtons()[1].click();
        const count = () => document.querySelectorAll('#beatPlotHost .up-beat-row').length;
        expect(count()).toBe(0);
        expect(document.querySelector('#beatPlotHost')?.textContent).toBe('');
        state.selectedPulseIds = new Set(pulses.map(pulse => pulse.id));
        render(state);
        expect(count()).toBe(8); // No cap when all eight are explicitly selected.
        expect(periodButtons()).toHaveLength(24);
        expect(periods.querySelectorAll('.beat-filter')).toHaveLength(24);
        expect(document.querySelector('#beatPlotHost')?.textContent).not.toContain('12a');
        expect(document.querySelector('#beatPlotHost')?.textContent).not.toContain('2a');
        const firstDot = () => periods.querySelector<HTMLButtonElement>('.beat-filter')!;
        const reset = document.querySelector<HTMLButtonElement>('#clearBeatFilters')!;
        expect(reset.disabled).toBe(true);
        expect(firstDot().getAttribute('aria-pressed')).toBe('false');
        firstDot().click();
        expect(firstDot().dataset.state).toBe('sig');
        expect(state.bin).toBe(1);
        expect(periodButtons()[1].getAttribute('aria-pressed')).toBe('true');
        expect(count()).toBe(4);
        firstDot().click();
        expect(firstDot().dataset.state).toBe('max');
        expect(count()).toBe(4);
        firstDot().click();
        expect(count()).toBe(0);
        expect(document.querySelector('#beatPlotHost')?.textContent).toContain('No selected pulses match');
        firstDot().click();
        expect(count()).toBe(8);
        firstDot().click();
        expect(reset.disabled).toBe(false);
        reset.click();
        expect(reset.disabled).toBe(true);
        expect(firstDot().dataset.state).toBe('inactive');
        expect(count()).toBe(8);
        state.selectedPulseIds = new Set([pulses[0].id, pulses[4].id]);
        render(state);
        expect(count()).toBe(2);

        // Hover triggers on the beat row container rather than individual circles.
        const firstBeatRow = document.querySelector<SVGElement>('#beatPlotHost .up-beat-row')!;
        firstBeatRow.style.transition = 'none';
        const rowRect = firstBeatRow.getBoundingClientRect();
        document.getElementById('beatPlotHost')!.dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, clientX: rowRect.left + 10, clientY: rowRect.top + 10,
        }));
        expect(firstBeatRow.dataset.hovered).toBe('true');
        expect(getComputedStyle(firstBeatRow).stroke).toBe('rgb(244, 162, 97)');
        expect(hoveredCalls.at(-1)).toEqual([firstBeatRow.dataset.pulseId, 'beat']);
        document.getElementById('beatPlotHost')!.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true }));
        expect(firstBeatRow.dataset.hovered).toBeUndefined();
        expect(hoveredCalls.at(-1)).toEqual([undefined, 'beat']);
        const type = document.querySelector<HTMLSelectElement>('#beatType')!;
        const controls = document.querySelector<HTMLElement>('.beats-controls')!;
        expect(controls.contains(type)).toBe(true);
        expect(controls.contains(reset)).toBe(false);
        expect(controls.querySelector('label')?.textContent).toContain('Original values');
        expect(controls.contains(document.querySelector('#beatRawToggle'))).toBe(true);
        const card = document.querySelector<HTMLElement>('.beats-card')!;
        const toolbar = card.querySelector<HTMLElement>('.beats-toolbar')!;
        const filterToolbar = card.querySelector<HTMLElement>('.beat-filter-toolbar')!;
        expect(filterToolbar.contains(reset)).toBe(true);
        expect(reset.getAttribute('aria-label')).toBe('Reset time filters');
        expect(reset.querySelector('svg')).not.toBeNull();
        expect(filterToolbar.querySelector('.beat-legend')).not.toBeNull();
        for (const width of [1100, 875, 425, 300]) {
            card.style.width = `${width}px`;
            const bar = toolbar.getBoundingClientRect();
            const title = toolbar.querySelector('.beats-title-group')!.getBoundingClientRect();
            const group = controls.getBoundingClientRect();
            expect(toolbar.scrollWidth).toBe(toolbar.clientWidth);
            expect(periods.scrollWidth).toBe(periods.clientWidth);
            expect(filterToolbar.scrollWidth).toBe(filterToolbar.clientWidth);
            if (width >= 875) {
                expect(group.top).toBeLessThan(title.bottom);
                expect(group.left).toBeGreaterThan(title.right);
                expect(group.height).toBe(type.getBoundingClientRect().height);
            } else {
                expect(group.top).toBeGreaterThan(title.bottom);
                expect(Math.abs(group.left - title.left)).toBeLessThan(1);
            }
            for (const control of controls.children) {
                const rect = control.getBoundingClientRect();
                expect(rect.left).toBeGreaterThanOrEqual(bar.left);
                expect(rect.right).toBeLessThanOrEqual(bar.right);
            }
        }
        card.style.width = '';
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
        const beatSort = document.querySelector<HTMLSelectElement>('#beatSort')!;
        const disabledSorts = () => Array.from(beatSort.querySelectorAll<HTMLOptionElement>('option:disabled'), option => option.value);
        expect(controls.contains(beatSort)).toBe(true);
        expect(Array.from(beatSort.options, option => option.value)).toEqual(['rank', 'similarity']);
        const cityScope = document.querySelector<HTMLSelectElement>('#similarityCityScope')!;
        expect(Array.from(cityScope.options, option => option.value)).toEqual(['both', 'same', 'other']);
        expect(beatSort.value).toBe('rank');
        expect(disabledSorts()).toEqual(['similarity']);
        state.searchReferenceIds = new Set([pulses[1].id, pulses[5].id]);
        state.similarityResult = searchSimilarPulses([pulses[1], pulses[5]], pulses);
        render(state);
        expect(disabledSorts()).toEqual([]);
        expect(document.querySelector<HTMLButtonElement>('[data-panel="similarityPanel"]')?.getAttribute('aria-selected')).toBe('true');
        expect(document.querySelector('#beatPlotHost .up-beat-pin')).toBeNull();
        expect(document.querySelector('#similarityPlotHost')?.textContent).toContain(pulses[1].id);
        expect(document.querySelector('#similarityPlotHost')?.textContent).toContain(pulses[5].id);
        expect(count()).toBe(2); // Similarity mode does not add unselected references or top matches.

        // Sorting selected beats by similarity groups by reference first.
        state.selectedPulseIds = new Set(pulses.map(pulse => pulse.id));
        render(state);
        const rowIds = () => Array.from(document.querySelectorAll<SVGElement>('#beatPlotHost .up-beat-row'), el => el.dataset.pulseId);
        beatSort.value = 'similarity';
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
        beatSort.value = 'similarity';
        beatSort.dispatchEvent(new Event('change'));
        state.searchReferenceIds.clear();
        state.similarityResult = undefined;
        render(state);
        expect(beatSort.value).toBe('rank');
        expect(disabledSorts()).toEqual(['similarity']);
        expect(document.querySelectorAll('#similarityPlotHost .autkMark')).toHaveLength(0);
        expect(document.querySelector('#similarityPlotHost svg')).not.toBeNull();
        expect(count()).toBe(0);
    });
});
