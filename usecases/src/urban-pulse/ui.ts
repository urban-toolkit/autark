import type { BrushExtent } from '@urban-toolkit/autk-plot';
import { bindUrl, choice, choices, custom, flag, integer, numbers, omitDefault } from '@urban-toolkit/autk-ui';
import { cameraParam } from '../shared/camera-param';
import type { Ring } from '@urban-toolkit/autk-core';
import {
    formatBinLabel,
    getBinLabels,
    RESOLUTION_BIN_COUNT,
    DEFAULT_BIN_BY_RESOLUTION,
} from './config';
import type { PulseResolution } from './config';
import type { UrbanPulseApp, UrbanPulseStateSnapshot } from './app';
import { UrbanPulsePlots } from './plot';
import { formatComparisonScope } from './similarity';
import type { SimilarityCityScope } from './similarity';
import { visibleBeatPulses } from './beat-plot';
import type { BeatSortOrder, BeatState, BeatType } from './beat-plot';

function byId<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing required UI element #${id}.`);
    return el as T;
}

function selectionSignature(ids: ReadonlySet<string>): string {
    return Array.from(ids).sort().join(',');
}

const ringsCodec = custom<readonly Ring[]>(
    (raw) => {
        if (!raw) return [];
        const rings: Ring[] = [];
        for (const chunk of raw.split(';')) {
            const nums = chunk.split(',').map(Number);
            if (nums.length < 6 || nums.length % 2 !== 0 || nums.some((n) => !Number.isFinite(n))) continue;
            const ring: [number, number][] = [];
            for (let i = 0; i < nums.length; i += 2) {
                ring.push([nums[i], nums[i + 1]]);
            }
            rings.push(ring);
        }
        return Object.freeze(rings);
    },
    (rings) => {
        if (!rings.length) return null;
        return rings
            .map((ring) => ring.map(([lon, lat]) => `${lon.toFixed(4)},${lat.toFixed(4)}`).join(','))
            .join(';');
    },
);

const pulseIdsCodec = custom<readonly string[] | null>(
    (raw) => raw === null ? null : Object.freeze([...new Set(raw ? raw.split(',') : [])]),
    (ids) => ids?.join(',') ?? null,
);

type BeatFilter = readonly [PulseResolution, number, BeatState];
const beatFiltersCodec = custom<readonly BeatFilter[]>(
    (raw) => Object.freeze((raw ?? '').split(',').flatMap((token): BeatFilter[] => {
        const [resolution, binText, state] = token.split(':');
        if (resolution !== 'hour' && resolution !== 'dayOfWeek' && resolution !== 'month') return [];
        if (state !== 'sig' && state !== 'max' && state !== 'none' && state !== 'missing') return [];
        const bin = Number(binText);
        return /^\d+$/.test(binText) && bin < RESOLUTION_BIN_COUNT[resolution] ? [[resolution, bin, state]] : [];
    })),
    (filters) => filters.length ? filters.map(([res, bin, state]) => `${res}:${bin}:${state}`).join(',') : null,
);

function brushBox(extent: BrushExtent | null): number[] | null {
    const { x, y } = extent?.normalized ?? {};
    return x && y ? [x[0], y[0], x[1], y[1]] : null;
}

export function initUi(app: UrbanPulseApp): () => void {
    const monitorTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('#monitorTabs [role="tab"]'));
    const tabPanels = new Map<string, HTMLElement>(
        monitorTabs.map((tab) => [tab.dataset.panel ?? '', byId<HTMLElement>(tab.dataset.panel ?? '')]),
    );

    const rankHosts: Record<PulseResolution, HTMLElement> = {
        hour: byId<HTMLElement>('rankHostHour'),
        dayOfWeek: byId<HTMLElement>('rankHostDay'),
        month: byId<HTMLElement>('rankHostMonth'),
    };
    const beatHost = byId<HTMLElement>('beatPlotHost');
    const beatScaleToggle = byId<HTMLInputElement>('beatRawToggle');
    const beatSummary = byId<HTMLElement>('beatSummary');
    const beatTypeSelect = byId<HTMLSelectElement>('beatType');
    const beatSortSelect = byId<HTMLSelectElement>('beatSort');
    const beatSimilaritySort = byId<HTMLOptionElement>('beatSimilaritySort');
    const beatPeriods = byId<HTMLElement>('beatPeriods');
    const clearBeatFilters = byId<HTMLButtonElement>('clearBeatFilters');
    const filtersByResolution = new Map<PulseResolution, Map<number, BeatState>>();

    const similarityScope = byId<HTMLElement>('similarityScope');
    const similarityCityScopeSelect = byId<HTMLSelectElement>('similarityCityScope');
    const similarityPlotHost = byId<HTMLElement>('similarityPlotHost');

    const pulseList = byId<HTMLElement>('pulseList');
    const selectionCount = byId<HTMLElement>('selectionCount');

    const resolutionCols = Array.from(document.querySelectorAll<HTMLElement>('[data-res-col]'));
    const resolutionButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.trio-col-head[data-resolution]'));

    const mapCardRefs = [0, 1].map((idx) => ({
        title: byId<HTMLElement>(`mapName${idx}`),
        badge: byId<HTMLElement>(`mapBadge${idx}`),
        status: byId<HTMLElement>(`mapStatus${idx}`),
        retryBtn: byId<HTMLButtonElement>(`mapRetry${idx}`),
        busyBanner: byId<HTMLElement>(`mapBusy${idx}`),
    }));

    const plots = new UrbanPulsePlots(
        {
            rankHosts,
            beatHost,
            similarityHost: similarityPlotHost,
        },
        {
            onRankSelection: (pulseIds, resolution, brushActive, committedExtent) => {
                if (committedExtent !== undefined) {
                    view.update(
                        { res: resolution, bRes: resolution, brush: null, rankBox: brushBox(committedExtent), ranked: brushActive ? pulseIds : null, simBrush: null, similar: null, similarityBox: null },
                        { history: 'push', source: 'plot' },
                    );
                } else if (view.value.res !== resolution) {
                    view.set('res', resolution, { history: 'push' });
                }
                app.setSelection(pulseIds, `rank:${resolution}`, brushActive);
            },
            onHover: (pulseId, source) => app.setHoveredPulse(pulseId, source),
            onBeatClick: (pulseId, resolution, bin) => app.selectBeat(pulseId, resolution, bin),
            onSimilaritySelection: (pulseIds, brushActive, committedExtent) => {
                if (committedExtent !== undefined) {
                    view.update(
                        { simBrush: null, similarityBox: brushBox(committedExtent), similar: brushActive ? pulseIds : null },
                        { history: 'push', source: 'plot' },
                    );
                }
                app.setSelection(pulseIds, 'similarity', brushActive);
            },
        },
        app.pulseIndex,
    );

    let beatHeaderResolution: PulseResolution | undefined;
    let lastRankKey = '';
    let lastBeatKey = '';
    let lastSimilarityKey = '';
    let lastSelectionSig = '';
    let lastOverviewSig = '';
    let lastSearchReferenceSignature = '';
    let boundDatasetIds: string[] = [];
    let latestState: UrbanPulseStateSnapshot | undefined;

    const TAB_TO_PANEL = {
        rank: 'rankPanel',
        similarity: 'similarityPanel',
        pulses: 'pulsesPanel',
    } as const;
    type MonitorTabKey = keyof typeof TAB_TO_PANEL;
    const PANEL_TO_TAB: Record<string, MonitorTabKey> = {
        rankPanel: 'rank',
        similarityPanel: 'similarity',
        pulsesPanel: 'pulses',
    };

    // Shareable URL-backed view state (resolution, tab, beat options, rank brush, map cameras & regions).
    const view = choices({
        res: omitDefault(choice(['hour', 'dayOfWeek', 'month'], 'hour')),
        tab: omitDefault(choice(['rank', 'similarity', 'pulses'], 'rank')),
        beat: omitDefault(choice(['function', 'significant', 'maxima'], 'function')),
        sort: omitDefault(choice(['rank', 'similarity'], 'rank')),
        raw: flag(),
        scope: omitDefault(choice(['both', 'same', 'other'], 'both')),
        bRes: omitDefault(choice(['legacy', 'hour', 'dayOfWeek', 'month'], 'legacy')),
        bin: integer({ min: 0, max: 23, fallback: null }),
        filters: beatFiltersCodec,
        rankBox: numbers(4, { digits: 8 }),
        similarityBox: numbers(4, { digits: 8 }),
        ranked: pulseIdsCodec,
        similar: pulseIdsCodec,
        brush: numbers(4, { digits: 0 }),
        simBrush: numbers(4, { digits: 0 }),
        cam0: cameraParam(),
        cam1: cameraParam(),
        r0: ringsCodec,
        r1: ringsCodec,
    });
    const unbindUrl = bindUrl(view, { part: 'hash' });
    const applyBeatFilters = (filters: readonly BeatFilter[]) => {
        filtersByResolution.clear();
        for (const [resolution, bin, value] of filters) {
            const byBin = filtersByResolution.get(resolution) ?? new Map<number, BeatState>();
            byBin.set(bin, value);
            filtersByResolution.set(resolution, byBin);
        }
    };
    const saveBeatFilters = () => {
        const filters: BeatFilter[] = [...filtersByResolution].flatMap(([resolution, values]) =>
            [...values].map(([bin, value]): BeatFilter => [resolution, bin, value]));
        view.set('filters', filters, { history: 'push' });
    };
    let restoring = false;
    const brushResolution = (state: typeof view.value): PulseResolution => state.bRes === 'legacy' ? state.res : state.bRes;

    app.onMapCameraEnd?.((index, cam) => {
        if (index === 0) view.set('cam0', cam, { history: 'replace', source: 'map' });
        else if (index === 1) view.set('cam1', cam, { history: 'replace', source: 'map' });
    });
    app.onMapRegionsChange?.((index, rings) => {
        if (index === 0) view.update({ r0: rings, simBrush: null, similar: null, similarityBox: null }, { history: 'push', source: 'map' });
        else if (index === 1) view.update({ r1: rings, simBrush: null, similar: null, similarityBox: null }, { history: 'push', source: 'map' });
    });

    const resolutionEvents = new AbortController();
    for (const col of resolutionCols) {
        const res = col.dataset.resCol as PulseResolution | undefined;
        if (!res) continue;
        col.addEventListener(
            'pointerdown',
            () => {
                if (view.value.res !== res) view.set('res', res, { history: 'push' });
            },
            { signal: resolutionEvents.signal },
        );
    }
    for (const btn of resolutionButtons) {
        const res = btn.dataset.resolution as PulseResolution | undefined;
        if (!res) continue;
        btn.addEventListener(
            'click',
            () => {
                if (view.value.res !== res) view.set('res', res, { history: 'push' });
            },
            { signal: resolutionEvents.signal },
        );
    }

    // Apply URL-restored initial view settings to inputs and app state.
    beatTypeSelect.value = view.value.beat;
    beatSortSelect.value = view.value.sort;
    beatScaleToggle.checked = view.value.raw;
    similarityCityScopeSelect.value = view.value.scope;

    let activeTabPanel: string = TAB_TO_PANEL[view.value.tab];
    const guide = document.getElementById('monitorGuide');
    const guides: Record<string, string> = {
        rankPanel: 'Brush a rank plot to filter results, or draw a map region to find similar pulses.',
        similarityPanel: 'Draw a region on either map to set references. Select matches to inspect their beats.',
        pulsesPanel: 'Select pulses from either city to inspect their beats below.',
    };

    const syncTabDom = (panelId: string): void => {
        activeTabPanel = panelId;
        if (guide) guide.textContent = guides[panelId] ?? guides.rankPanel;
        for (const tab of monitorTabs) {
            const active = tab.dataset.panel === panelId;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
        }
        for (const [id, panel] of tabPanels.entries()) {
            panel.hidden = id !== panelId;
        }
        if (latestState) {
            // Revealing an existing plot must not rebuild its SVG or discard its brush.
            renderPlots(latestState);
        }
    };

    const activateTab = (panelId: string, history: 'push' | 'replace' = 'push'): void => {
        const key = PANEL_TO_TAB[panelId];
        if (key && view.value.tab !== key) {
            view.set('tab', key, { history });
        } else {
            syncTabDom(panelId);
        }
    };
    syncTabDom(activeTabPanel);

    for (const tab of monitorTabs) {
        tab.addEventListener('click', () => {
            if (tab.dataset.panel) activateTab(tab.dataset.panel);
        });
        tab.addEventListener('keydown', (event) => {
            const index = monitorTabs.indexOf(tab);
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? monitorTabs.length - 1
                : event.key === 'ArrowLeft' ? (index + monitorTabs.length - 1) % monitorTabs.length
                    : event.key === 'ArrowRight' ? (index + 1) % monitorTabs.length : -1;
            if (next < 0) return;
            event.preventDefault();
            const target = monitorTabs[next];
            if (target.dataset.panel) activateTab(target.dataset.panel);
            target.focus();
        });
    }

    const onBeatRawToggle = (): void => {
        view.set('raw', beatScaleToggle.checked);
        app.setUseRawBeatValues(beatScaleToggle.checked);
    };

    const onKeyDown = (event: KeyboardEvent): void => {
        if (event.defaultPrevented) return;
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
            return;
        }
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            app.stepBin(-1);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            app.stepBin(1);
        }
    };

    beatScaleToggle.addEventListener('change', onBeatRawToggle);
    window.addEventListener('keydown', onKeyDown);

    const onBeatTypeChange = (): void => {
        view.set('beat', beatTypeSelect.value as BeatType, { history: 'push' });
        if (latestState) renderPlots(latestState);
    };
    const onBeatSortChange = (): void => {
        view.set('sort', beatSortSelect.value as BeatSortOrder, { history: 'push' });
        if (latestState) renderPlots(latestState);
    };
    const onSimilarityCityScopeChange = (): void => {
        const nextScope = similarityCityScopeSelect.value as SimilarityCityScope;
        view.update({ scope: nextScope, simBrush: null, similar: null, similarityBox: null }, { history: 'push' });
    };

    // Legacy links need chart geometry once. New links restore independently of the visible tab.
    const withMeasurablePanel = <T>(id: string, read: () => T): T => {
        const panel = tabPanels.get(id)!;
        const hidden = panel.hidden;
        panel.hidden = false;
        try { return read(); }
        finally { panel.hidden = hidden; }
    };

    const restoreBrushes = (next: typeof view.value, previous?: typeof view.value) => {
        const resolution = brushResolution(next);
        if (previous) plots.setRankBrushExtent(brushResolution(previous), null);
        lastRankKey = '';
        lastSimilarityKey = '';
        let ranked = next.ranked;
        if (ranked === null && next.brush) {
            const [x0, y0, x1, y1] = next.brush;
            const state = app.getSnapshot();
            ranked = withMeasurablePanel('rankPanel', () => {
                plots.renderRankPlots(state.allPulses, state.datasetLabels, state.overviewPulseIds);
                return plots.setRankBrushExtent(resolution, { x: [x0, x1], y: [y0, y1] });
            });
        }
        if (ranked !== null || previous) app.setSelection(ranked ?? [], `rank:${resolution}`, ranked !== null);
        if (previous) plots.setSimilarityBrushExtent(null);
        let similar = next.similar;
        if (similar === null && !next.simBrush) return;
        const state = app.getSnapshot();
        if (similar === null && next.simBrush && state.similarityResult) {
            const [x0, y0, x1, y1] = next.simBrush;
            similar = withMeasurablePanel('similarityPanel', () => {
                plots.renderSimilarityPlot(state.similarityResult, state.selectedPulseIds);
                return plots.setSimilarityBrushExtent({ x: [x0, x1], y: [y0, y1] });
            });
        }
        if (similar !== null && state.similarityResult) {
            const matches = new Set(state.similarityResult.matches.map(({ pulse }) => pulse.id));
            app.setSelection(similar.filter((id) => matches.has(id)), 'similarity', true);
            if (next.similar !== null) plots.setSelection(app.getSnapshot().selectedPulseIds);
        }
    };

    const applySavedState = (next: typeof view.value, prev?: typeof view.value) => {
        restoring = true;
        try {
            if (!prev || next.res !== prev.res) app.setResolution(next.res);
            if (!prev || next.bin !== prev.bin || next.res !== prev.res) {
                app.setBin(Math.min(next.bin ?? DEFAULT_BIN_BY_RESOLUTION[next.res], RESOLUTION_BIN_COUNT[next.res] - 1));
            }
            if (!prev || next.raw !== prev.raw) app.setUseRawBeatValues(next.raw);
            if (!prev || next.scope !== prev.scope) app.setSimilarityCityScope(next.scope);
            if (next.cam0 !== (prev?.cam0 ?? null)) app.setMapCamera(0, next.cam0);
            if (next.cam1 !== (prev?.cam1 ?? null)) app.setMapCamera(1, next.cam1);
            if (prev ? next.r0 !== prev.r0 : next.r0.length) app.setMapRegions(0, next.r0);
            if (prev ? next.r1 !== prev.r1 : next.r1.length) app.setMapRegions(1, next.r1);
            if (!prev || next.brush !== prev.brush || next.ranked !== prev.ranked || next.similar !== prev.similar
                || next.rankBox !== prev.rankBox || next.similarityBox !== prev.similarityBox
                || next.simBrush !== prev.simBrush || brushResolution(next) !== brushResolution(prev)
                || next.scope !== prev.scope || next.r0 !== prev.r0 || next.r1 !== prev.r1) {
                restoreBrushes(next, prev);
            }
        } finally {
            restoring = false;
        }
    };

    const unsubscribeView = view.onChange((next, prev, opts) => {
        beatTypeSelect.value = next.beat;
        beatSortSelect.value = next.sort;
        beatScaleToggle.checked = next.raw;
        similarityCityScopeSelect.value = next.scope;
        if (next.filters !== prev.filters) applyBeatFilters(next.filters);
        if (opts.source === 'url') {
            applySavedState(next, prev);
            lastSearchReferenceSignature = selectionSignature(app.getSnapshot().searchReferenceIds);
            latestState = undefined;
            syncTabDom(TAB_TO_PANEL[next.tab]);
            render(app.getSnapshot());
            return;
        }
        if (opts.source !== 'app' && next.res !== prev.res) app.setResolution(next.res);
        if (next.raw !== prev.raw) app.setUseRawBeatValues(next.raw);
        if (next.scope !== prev.scope) app.setSimilarityCityScope(next.scope);
        if (next.tab !== prev.tab) syncTabDom(TAB_TO_PANEL[next.tab]);
        else if (latestState && (next.beat !== prev.beat || next.sort !== prev.sort || next.filters !== prev.filters)) renderPlots(latestState);
    });
    const onClearBeatFilters = (): void => {
        if (!latestState) return;
        filtersByResolution.delete(latestState.resolution);
        saveBeatFilters();
    };
    beatTypeSelect.addEventListener('change', onBeatTypeChange);
    beatSortSelect.addEventListener('change', onBeatSortChange);
    similarityCityScopeSelect.addEventListener('change', onSimilarityCityScopeChange);
    clearBeatFilters.addEventListener('click', onClearBeatFilters);

    const renderPlots = (state: UrbanPulseStateSnapshot): void => {
        const rankPanel = tabPanels.get('rankPanel');
        const simPanel = tabPanels.get('similarityPanel');

        const rankKey = String(state.allPulses.length);
        const redrawRank = Boolean(rankPanel && !rankPanel.hidden && rankKey !== lastRankKey);
        if (redrawRank) {
            plots.renderRankPlots(state.allPulses, state.datasetLabels, state.overviewPulseIds);
            lastRankKey = rankKey;
        }

        // 2. Full-width paper-faithful Pulse Beats for the active resolution.
        const filters = filtersByResolution.get(state.resolution) ?? new Map<number, BeatState>();
        const hasSearchReference = Boolean(state.similarityResult?.references.length);
        beatSortSelect.value = hasSearchReference ? view.value.sort : 'rank';
        beatSimilaritySort.disabled = !hasSearchReference;
        beatSortSelect.title = hasSearchReference
            ? 'Overall rank sorts by prominence. Similarity sorts by distance to map references.'
            : 'Draw a map region containing a pulse to enable similarity sorting.';
        const beatSort = beatSortSelect.value as BeatSortOrder;
        const beatPulses = visibleBeatPulses(state.allPulses, state.selectedPulseIds, state.resolution, filters, beatSort, state.similarityResult);
        const beatType = beatTypeSelect.value as BeatType;
        const distanceByPulseId = new Map(state.similarityResult?.matches.map(match => [match.pulse.id, match.distance]));
        const resolution = state.resolution;
        const labels = getBinLabels(resolution);
        // Keep both controls in place across bin and heatmap updates so keyboard focus is retained.
        if (beatHeaderResolution !== resolution) {
            beatHeaderResolution = resolution;
            beatPeriods.replaceChildren(...labels.map((label, bin) => {
                const column = document.createElement('div');
                column.className = 'beat-period';
                const period = document.createElement('button');
                period.type = 'button';
                period.className = 'beat-bin';
                period.textContent = resolution === 'hour' ? String(bin + 1) : label;
                period.setAttribute('aria-label', `Select ${label} for both maps`);
                period.title = `Show ${label} on both maps`;
                period.addEventListener('click', () => app.setBin(bin));

                const filter = document.createElement('button');
                filter.type = 'button';
                filter.className = 'beat-filter';
                const dot = document.createElement('span');
                dot.className = 'beat-filter-dot';
                dot.setAttribute('aria-hidden', 'true');
                filter.append(dot);
                filter.addEventListener('click', () => {
                    const currentFilters = filtersByResolution.get(resolution) ?? new Map<number, BeatState>();
                    const cycle: (BeatState | undefined)[] = [undefined, 'sig', 'max', 'none'];
                    const next = cycle[(cycle.indexOf(currentFilters.get(bin)) + 1) % cycle.length];
                    if (next) currentFilters.set(bin, next);
                    else currentFilters.delete(bin);
                    filtersByResolution.set(resolution, currentFilters);
                    saveBeatFilters();
                });
                column.append(period, filter);
                return column;
            }));
        }
        const filterLabels = { sig: 'Significant maximum', max: 'Local maximum only', none: 'Not a maximum', missing: 'Missing' };
        labels.forEach((label, bin) => {
            const column = beatPeriods.children[bin];
            const active = filters.get(bin);
            const description = `${label}: ${active ? filterLabels[active] : 'No filter'}. Click to cycle.`;
            column.children[0].setAttribute('aria-pressed', String(bin === state.bin));
            const filter = column.children[1];
            filter.setAttribute('data-state', active ?? 'inactive');
            filter.setAttribute('aria-pressed', String(Boolean(active)));
            filter.setAttribute('aria-label', description);
            filter.setAttribute('title', description);
        });
        clearBeatFilters.disabled = filters.size === 0;
        const beatKey = [
            activeTabPanel,
            beatPulses.map((p) => p.id).join(','),
            selectionSignature(state.selectedPulseIds),
            state.resolution,
            state.bin,
            state.useRawBeatValues ? 'raw' : 'norm',
            selectionSignature(state.searchReferenceIds),
            beatType,
            beatSort,
            [...filters].map(([bin, value]) => `${bin}:${value}`).join(','),
        ].join('|');

        if (beatKey !== lastBeatKey) {
            const { hasRawValues } = plots.renderBeatPlot(
                beatPulses,
                state.resolution,
                state.bin,
                {
                    useRawValues: state.useRawBeatValues,
                    searchReferenceIds: state.searchReferenceIds,
                    beatType,
                    distanceByPulseId,
                },
            );
            beatScaleToggle.disabled = !hasRawValues || beatType !== 'function';
            beatScaleToggle.checked = beatType === 'function' && hasRawValues && state.useRawBeatValues;
            beatSummary.textContent = `${beatPulses.length} selected pulses${filters.size ? ' · Filtered' : ''}`;
            if (beatPulses.length === 0 && state.selectedPulseIds.size > 0) {
                beatHost.textContent = 'No selected pulses match the time filters.';
            }
            lastBeatKey = beatKey;
        }

        // 3. Similarity scatterplot.
        const sim = state.similarityResult;
        const cityScope = state.similarityCityScope ?? 'both';
        const simKey = `${selectionSignature(state.searchReferenceIds)}:${cityScope}:${state.overviewFilterActive}:${selectionSignature(state.overviewPulseIds)}:${sim?.matches.map(match => `${match.pulse.id}:${match.referenceId}`).join(',') ?? ''}`;
        const redrawSimilarity = Boolean(simPanel && !simPanel.hidden && simKey !== lastSimilarityKey);
        if (redrawSimilarity) {
            plots.renderSimilarityPlot(sim, state.selectedPulseIds);
            lastSimilarityKey = simKey;

        }

        // Rank Overview drives the search but must never receive selection from its results.
        const overviewSignature = `${state.overviewFilterActive}:${selectionSignature(state.overviewPulseIds)}`;
        if (overviewSignature !== lastOverviewSig) {
            plots.setOverviewSelection(state.overviewPulseIds, state.selectionSource, !state.overviewFilterActive && state.selectionSource === 'ui');
            lastOverviewSig = overviewSignature;
        }
        const nextSelectionSig = `${state.similarityFilterActive}:${selectionSignature(state.selectedPulseIds)}`;
        if (nextSelectionSig !== lastSelectionSig) {
            plots.setSelection(state.selectedPulseIds, state.selectionSource);
            lastSelectionSig = nextSelectionSig;
        }
        const { rankBox, similarityBox } = view.value;
        if (redrawRank && rankBox && state.overviewFilterActive) {
            plots.restoreRankBrush(brushResolution(view.value), rankBox, state.overviewPulseIds);
        }
        if (redrawSimilarity && similarityBox && state.similarityFilterActive) {
            plots.restoreSimilarityBrush(similarityBox, state.selectedPulseIds);
        }
    };

    const render = (state: UrbanPulseStateSnapshot): void => {
        if (restoring) return;
        latestState = state;
        const referenceSignature = selectionSignature(state.searchReferenceIds);
        if (referenceSignature !== lastSearchReferenceSignature) {
            lastSearchReferenceSignature = referenceSignature;
            if (state.searchReferenceIds.size > 0) activateTab('similarityPanel');
            if (latestState !== state) return;
        }
        if (state.selectionSource === 'map' && !state.similarityFilterActive
            && (view.value.simBrush !== null || view.value.similar !== null)) {
            view.update({ simBrush: null, similar: null, similarityBox: null });
        }

        // Highlight active resolution column across both Rank and Beats trios.
        for (const col of resolutionCols) {
            col.dataset.activeRes = String(col.dataset.resCol === state.resolution);
        }

        if (boundDatasetIds.length === 0 && state.views.length > 0) {
            boundDatasetIds = state.views.map((v) => v.dataset.id);
            state.views.forEach((view, idx) => {
                const refs = mapCardRefs[idx];
                if (!refs) return;
                refs.retryBtn.addEventListener('click', () => {
                    app.retryOverlay(view.dataset.id);
                });
            });
        }

        const bin = state.bin === DEFAULT_BIN_BY_RESOLUTION[state.resolution] ? null : state.bin;
        if (view.value.res !== state.resolution || view.value.bin !== bin) {
            view.update({ res: state.resolution, bin }, { history: 'replace', source: 'app' });
        }
        for (const btn of resolutionButtons) {
            const res = btn.dataset.resolution as PulseResolution;
            btn.setAttribute('aria-pressed', String(res === state.resolution));
            btn.disabled = !state.availableResolutions.includes(res);
        }

        const currentBinLabel = formatBinLabel(state.resolution, state.bin);

        state.views.forEach((view, idx) => {
            const refs = mapCardRefs[idx];
            if (!refs) return;
            const { dataset, overlay } = view;

            refs.title.textContent = dataset.label;
            refs.busyBanner.hidden = !overlay.busy;
            refs.badge.title = '';

            if (!overlay.available) {
                refs.badge.textContent = 'Overlay disabled';
                refs.badge.dataset.state = 'error';
                refs.status.textContent = overlay.disabledReason ?? 'Raw event data unavailable.';
                refs.status.hidden = false;
                refs.retryBtn.hidden = true;
            } else if (overlay.errorMessage) {
                const shownText = overlay.displayedBin
                    ? `Showing ${formatBinLabel(overlay.displayedBin.resolution, overlay.displayedBin.bin)} (stale)`
                    : 'No overlay';
                refs.badge.textContent = shownText;
                refs.badge.dataset.state = 'error';
                refs.status.textContent = `Update failed: ${overlay.errorMessage}`;
                refs.status.hidden = false;
                refs.retryBtn.hidden = false;
            } else if (overlay.displayedBin) {
                const shownLabel = formatBinLabel(overlay.displayedBin.resolution, overlay.displayedBin.bin);
                const count = overlay.eventCount ?? 0;
                if (overlay.durationMs !== undefined) refs.badge.title = `Updated in ${Math.round(overlay.durationMs)} ms`;
                refs.badge.textContent = count === 0
                    ? `${shownLabel} · 0 events`
                    : `${shownLabel} · ${count} events`;
                refs.badge.dataset.state = count === 0 ? 'empty' : 'ok';
                refs.status.hidden = true;
                refs.retryBtn.hidden = true;
            } else {
                refs.badge.textContent = `Loading ${currentBinLabel}…`;
                refs.badge.dataset.state = 'loading';
                refs.status.hidden = true;
                refs.retryBtn.hidden = true;
            }
        });

        const sim = state.similarityResult;
        const cityScope = state.similarityCityScope ?? 'both';
        similarityCityScopeSelect.value = cityScope;
        const cityScopeLabels: Record<SimilarityCityScope, string> = {
            both: 'Both cities',
            same: 'Same city',
            other: 'Other city',
        };
        if (!sim) {
            similarityScope.textContent = 'Draw a selection on a map to search for similar pulses.';
        } else if (sim.matches.length === 0) {
            similarityScope.textContent = sim.incomparableCount > 0
                ? 'No comparable pulses (no common complete resolutions).'
                : `No matching pulses in ${cityScopeLabels[cityScope].toLowerCase()}.`;
        } else {
            const excludedNote = sim.incomparableCount > 0 ? ` · ${sim.incomparableCount} excluded` : '';
            similarityScope.textContent = `${sim.references.length} map reference${sim.references.length === 1 ? '' : 's'} · ${cityScopeLabels[cityScope]} · ${formatComparisonScope(sim.comparedResolutions)}${excludedNote}`;
        }

        const selectedCount = state.selectedPulseIds.size;
        selectionCount.textContent = selectedCount === 0
            ? 'No selection'
            : `${selectedCount} selected`;

        pulseList.replaceChildren();
        for (const mapView of state.views) {
            const group = document.createElement('div');
            group.className = 'pulse-group';

            const heading = document.createElement('h3');
            heading.className = 'pulse-group-title';
            heading.dataset.dataset = mapView.dataset.id;
            heading.textContent = `${mapView.dataset.label} (${mapView.pulses.length})`;
            group.appendChild(heading);

            const list = document.createElement('ul');
            list.className = 'pulse-items';

            for (const pulse of mapView.pulses) {
                const isSelected = state.selectedPulseIds.has(pulse.id);

                const li = document.createElement('li');
                li.className = 'pulse-item-row';

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'pulse-row';
                btn.setAttribute('aria-pressed', String(isSelected));
                btn.addEventListener('click', () => {
                    view.update({ similar: null, simBrush: null, similarityBox: null });
                    app.togglePulseSelection(pulse.id);
                });

                const nameSpan = document.createElement('span');
                nameSpan.className = 'pulse-name';
                nameSpan.textContent = pulse.name;

                const metaSpan = document.createElement('span');
                metaSpan.className = 'pulse-meta';
                metaSpan.textContent = `R ${pulse.overallRank.toFixed(2)}`;

                btn.append(nameSpan, metaSpan);

                li.appendChild(btn);
                list.appendChild(li);
            }

            group.appendChild(list);
            pulseList.appendChild(group);
        }

        if (latestState !== state) return;
        renderPlots(state);
    };

    const monitorColumn = document.querySelector<HTMLElement>('.monitor-column') ?? beatHost;
    let lastObservedWidth = Math.round(monitorColumn.clientWidth);
    const resizeObserver = new ResizeObserver((entries) => {
        const nextWidth = Math.round(entries[0]?.contentRect.width ?? monitorColumn.clientWidth);
        if (!latestState || nextWidth < 200 || nextWidth === lastObservedWidth) return;
        lastObservedWidth = nextWidth;
        lastRankKey = '';
        lastBeatKey = '';
        lastSimilarityKey = '';
        renderPlots(latestState);
    });
    resizeObserver.observe(monitorColumn);

    applyBeatFilters(view.value.filters);
    applySavedState(view.value);
    lastSearchReferenceSignature = selectionSignature(app.getSnapshot().searchReferenceIds);
    const unsubscribe = app.subscribe(render);
    const unsubscribeHover = app.subscribeHover((pulseId, source) => {
        plots.setHover(pulseId, source);
    });

    return () => {
        unsubscribe();
        unsubscribeHover();
        unsubscribeView();
        unbindUrl();
        resolutionEvents.abort();
        resizeObserver.disconnect();
        plots.destroy();
        beatScaleToggle.removeEventListener('change', onBeatRawToggle);
        beatTypeSelect.removeEventListener('change', onBeatTypeChange);
        beatSortSelect.removeEventListener('change', onBeatSortChange);
        similarityCityScopeSelect.removeEventListener('change', onSimilarityCityScopeChange);
        clearBeatFilters.removeEventListener('click', onClearBeatFilters);
        window.removeEventListener('keydown', onKeyDown);
    };
}
