import { reportError } from '../shared/ui';
import type { BrushExtent } from '@urban-toolkit/autk-plot';
import { bindUrl, choice, choices, custom, flag, integer, numbers, omitDefault, ringsParam } from '@urban-toolkit/autk-ui';
import { bindOverflow, type GridRegionController, bindTabs, button, checkbox, emptyState, list, progressBanner, rowAction, section, select } from '@urban-toolkit/autk-ui/dom';
import { cameraParam } from '../shared/camera-param';
import {
    formatBinLabel,
    getBinLabels,
    RESOLUTION_BIN_COUNT,
    DEFAULT_BIN_BY_RESOLUTION,
} from './config';
import type { PulseResolution } from './config';
import type { UrbanPulseApp, UrbanPulseStateSnapshot } from './app';
import { restorePulseKeys } from './selection';
import { UrbanPulsePlots } from './plot';
import { formatComparisonScope } from './similarity';
import type { SimilarityCityScope } from './similarity';
import { visibleBeatPulses } from './beat-plot';
import type { BeatState } from './beat-plot';

function byId<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing required UI element #${id}.`);
    return el as T;
}

function selectionSignature(ids: ReadonlySet<string>): string {
    return Array.from(ids).sort().join(',');
}

const ringsCodec = ringsParam({ digits: 4 });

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

export function initUi(app: UrbanPulseApp, inspector: GridRegionController): () => void {
    const panels = {
        rank: byId('rankPanel'),
        similarity: byId('similarityPanel'),
        pulses: byId('pulsesPanel'),
    };
    const rankHosts: Record<PulseResolution, HTMLElement> = {
        hour: byId<HTMLElement>('rankHostHour'),
        dayOfWeek: byId<HTMLElement>('rankHostDay'),
        month: byId<HTMLElement>('rankHostMonth'),
    };
    const beatHost = byId<HTMLElement>('beatPlotHost');
    const beatSummary = byId<HTMLElement>('beatSummary');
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

    const mapCardRefs = [0, 1].map((idx) => {
        const banner = progressBanner();
        banner.element.id = `mapBusy${idx}`;
        banner.element.dataset.autkRegion = 'banner';
        byId(`mapCanvas${idx}`).closest('.map-card')!.append(banner.element);
        const error = byId(`mapStatusWrap${idx}`);
        const retry = button({
            label: 'Retry',
            variant: 'primary',
            onClick: () => {
                const city = app.getSnapshot().views[idx];
                if (city) app.retryOverlay(city.dataset.id);
            },
        });
        retry.element.id = `mapRetry${idx}`;
        error.append(retry.element);
        return {
            title: byId(`mapName${idx}`),
            badge: byId(`mapBadge${idx}`),
            status: byId(`mapStatus${idx}`),
            error, retry, banner,
        };
    });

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
    let latestState: UrbanPulseStateSnapshot | undefined;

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

    const offCamera = app.onMapCameraEnd?.((index, cam) => {
        if (restoring) return;
        if (index === 0) view.set('cam0', cam, { history: 'replace', source: 'map' });
        else if (index === 1) view.set('cam1', cam, { history: 'replace', source: 'map' });
    });
    const offRegions = app.onMapRegionsChange?.((index, rings) => {
        if (restoring) return;
        try { ringsCodec.format(rings); }
        catch (error) { reportError(error); return; }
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

    const unbindTabs = bindTabs(view, 'tab', {
        tablist: byId('monitorTabs'),
        label: 'Pulse Monitor views',
        history: 'push',
        tab: (key) => ({ button: byId<HTMLButtonElement>(`${key}Tab`), panel: panels[key] }),
    });
    const guide = byId('monitorGuide');
    const guides = {
        rank: 'Brush a rank plot to filter results, or draw a map region to find similar pulses.',
        similarity: 'Draw a region on either map to set references. Select matches to inspect their beats.',
        pulses: 'Select pulses from either city to inspect their beats below.',
    };
    guide.textContent = guides[view.value.tab];
    similarityCityScopeSelect.value = view.value.scope;

    const beat = select(view, 'beat', {
        label: 'Beat type', history: 'push',
        text: (value) => ({ function: 'Function beats', significant: 'Significant beats', maxima: 'Maxima beats' })[value],
    });
    const sort = select(view, 'sort', {
        label: 'Sort beats', history: 'push',
        text: (value) => value === 'rank' ? 'Sort: Overall rank' : 'Sort: Similarity',
    });
    let rawAvailable = false;
    const raw = checkbox(view, 'raw', {
        label: 'Original values',
        title: 'Show original activity values instead of normalized values. Applies to Function beats only.',
        disabled: (state) => !rawAvailable || state.beat !== 'function',
    });
    beat.element.id = 'beatType';
    sort.element.id = 'beatSort';
    raw.input.id = 'beatRawToggle';
    const similarityOption = sort.element.querySelector<HTMLOptionElement>('[value="similarity"]')!;
    const beatControls = byId('beatControls');
    beatControls.replaceChildren(beat.element, sort.element, raw.element);
    const releaseTools = bindOverflow(beatControls, {
        label: 'More beat controls',
        items: [{ element: beat.element, priority: 2 }, { element: sort.element, priority: 1 }, raw],
    });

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

    window.addEventListener('keydown', onKeyDown);

    const onSimilarityCityScopeChange = (): void => {
        const nextScope = similarityCityScopeSelect.value as SimilarityCityScope;
        view.update({ scope: nextScope, simBrush: null, similar: null, similarityBox: null }, { history: 'push' });
    };

    // Legacy links need chart geometry once. New links restore independently of the visible tab.
    const withMeasurablePanel = <T>(panel: HTMLElement, read: () => T): T => {
        const hidden = panel.hidden;
        const collapsed = inspector.isCollapsed();
        if (collapsed) inspector.expand();
        panel.hidden = false;
        try { return read(); }
        finally {
            panel.hidden = hidden;
            if (collapsed) inspector.collapse();
        }
    };

    const restoreBrushes = (next: typeof view.value, previous?: typeof view.value) => {
        const resolution = brushResolution(next);
        if (previous) {
            app.setHoveredPulse(undefined);
            plots.setRankBrushExtent(brushResolution(previous), null);
            plots.setSimilarityBrushExtent(null);
        }
        lastRankKey = '';
        lastSimilarityKey = '';
        let ranked = next.ranked;
        if (ranked?.length) {
            ranked = restorePulseKeys(ranked, app.getSnapshot().allPulses.map(pulse => pulse.id));
        }
        if (next.ranked === null && next.brush) {
            const [x0, y0, x1, y1] = next.brush;
            const state = app.getSnapshot();
            ranked = withMeasurablePanel(panels.rank, () => {
                plots.renderRankPlots(state.allPulses, state.datasetLabels, state.overviewPulseIds);
                return plots.setRankBrushExtent(resolution, { x: [x0, x1], y: [y0, y1] });
            });
        }
        if (ranked !== null || previous) app.setSelection(ranked ?? [], `rank:${resolution}`, ranked !== null);
        let similar = next.similar;
        if (similar === null && !next.simBrush) return;
        const state = app.getSnapshot();
        if (similar === null && next.simBrush && state.similarityResult) {
            const [x0, y0, x1, y1] = next.simBrush;
            similar = withMeasurablePanel(panels.similarity, () => {
                plots.renderSimilarityPlot(state.similarityResult, state.selectedPulseIds);
                return plots.setSimilarityBrushExtent({ x: [x0, x1], y: [y0, y1] });
            });
        }
        if (similar !== null && state.similarityResult) {
            const found = restorePulseKeys(similar, state.similarityResult.matches.map(({ pulse }) => pulse.id));
            app.setSelection(found ?? [], 'similarity', found !== null);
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
        if (next.tab !== prev.tab) guide.textContent = guides[next.tab];
        similarityCityScopeSelect.value = next.scope;
        if (next.filters !== prev.filters) applyBeatFilters(next.filters);
        if (opts.source === 'url') {
            applySavedState(next, prev);
            lastSearchReferenceSignature = selectionSignature(app.getSnapshot().searchReferenceIds);
            latestState = undefined;
            render(app.getSnapshot());
            return;
        }
        if (opts.source !== 'app' && next.res !== prev.res) app.setResolution(next.res);
        if (next.raw !== prev.raw) app.setUseRawBeatValues(next.raw);
        if (next.scope !== prev.scope) app.setSimilarityCityScope(next.scope);
        if (latestState && (next.tab !== prev.tab || next.beat !== prev.beat || next.sort !== prev.sort || next.filters !== prev.filters)) {
            renderPlots(latestState);
        }
    });
    const onClearBeatFilters = (): void => {
        if (!latestState) return;
        filtersByResolution.delete(latestState.resolution);
        saveBeatFilters();
    };
    similarityCityScopeSelect.addEventListener('change', onSimilarityCityScopeChange);
    clearBeatFilters.addEventListener('click', onClearBeatFilters);

    const renderPlots = (state: UrbanPulseStateSnapshot): void => {
        const rankKey = String(state.allPulses.length);
        const redrawRank = Boolean(!panels.rank.hidden && rankKey !== lastRankKey);
        if (redrawRank) {
            plots.renderRankPlots(state.allPulses, state.datasetLabels, state.overviewPulseIds);
            lastRankKey = rankKey;
        }

        // 2. Full-width paper-faithful Pulse Beats for the active resolution.
        const filters = filtersByResolution.get(state.resolution) ?? new Map<number, BeatState>();
        const hasSearchReference = Boolean(state.similarityResult?.references.length);
        const beatSort = hasSearchReference ? view.value.sort : 'rank';
        sort.element.value = beatSort;
        similarityOption.disabled = !hasSearchReference;
        sort.element.title = hasSearchReference
            ? 'Overall rank sorts by prominence. Similarity sorts by distance to map references.'
            : 'Draw a map region containing a pulse to enable similarity sorting.';
        const beatPulses = visibleBeatPulses(state.allPulses, state.selectedPulseIds, state.resolution, filters, beatSort, state.similarityResult);
        const beatType = view.value.beat;
        const distanceByPulseId = new Map(state.similarityResult?.matches.map(match => [match.pulse.id, match.distance]));
        const resolution = state.resolution;
        const labels = getBinLabels(resolution);
        // Keep both controls in place across bin and heatmap updates so keyboard focus is retained.
        if (beatHeaderResolution !== resolution) {
            beatHeaderResolution = resolution;
            beatPeriods.dataset.resolution = resolution;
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
            view.value.tab,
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
            rawAvailable = hasRawValues;
            raw.input.disabled = !rawAvailable || beatType !== 'function';
            raw.input.checked = !raw.input.disabled && state.useRawBeatValues;
            beatSummary.textContent = `${beatPulses.length} selected ${beatPulses.length === 1 ? 'pulse' : 'pulses'}${filters.size ? ' · Filtered' : ''}`;
            if (beatPulses.length === 0 && state.selectedPulseIds.size > 0) {
                beatHost.replaceChildren(emptyState({ title: 'No selected pulses match the time filters.' }).element);
            }
            lastBeatKey = beatKey;
        }

        // 3. Similarity scatterplot.
        const sim = state.similarityResult;
        const cityScope = state.similarityCityScope ?? 'both';
        const simKey = `${selectionSignature(state.searchReferenceIds)}:${cityScope}:${state.overviewFilterActive}:${selectionSignature(state.overviewPulseIds)}:${sim?.matches.map(match => `${match.pulse.id}:${match.referenceId}`).join(',') ?? ''}`;
        const redrawSimilarity = Boolean(!panels.similarity.hidden && simKey !== lastSimilarityKey);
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

    // The two city datasets are fixed for the session. Keep focus during selection and bin changes.
    const pulseRows = new Map<string, ReturnType<typeof rowAction>>();
    pulseList.replaceChildren();
    for (const { dataset, pulses } of app.getSnapshot().views) {
        const actions = pulses.map(pulse => {
            const row = rowAction({
                label: pulse.name,
                detail: `R ${pulse.overallRank.toFixed(2)}`,
                className: 'pulse-row',
                onClick: () => {
                    view.update({ similar: null, simBrush: null, similarityBox: null });
                    app.togglePulseSelection(pulse.id);
                },
            });
            pulseRows.set(pulse.id, row);
            return row;
        });
        const group = section({
            title: `${dataset.label} (${pulses.length})`,
            content: list(actions, { label: dataset.label }),
        });
        group.title.classList.add('pulse-group-title');
        group.title.dataset.dataset = dataset.id;
        pulseList.append(group.element);
    }

    const render = (state: UrbanPulseStateSnapshot): void => {
        if (restoring) return;
        latestState = state;
        const referenceSignature = selectionSignature(state.searchReferenceIds);
        if (referenceSignature !== lastSearchReferenceSignature) {
            lastSearchReferenceSignature = referenceSignature;
            if (state.searchReferenceIds.size > 0) {
                inspector.expand();
                view.set('tab', 'similarity', { history: 'push' });
            }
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
            if (overlay.busy) refs.banner.show('Updating…');
            else refs.banner.hide();
            refs.badge.title = '';

            if (!overlay.available) {
                refs.badge.textContent = 'Overlay disabled';
                refs.badge.dataset.tone = 'error';
                refs.status.textContent = overlay.disabledReason ?? 'Raw event data unavailable.';
                refs.error.hidden = false;
                refs.retry.element.hidden = true;
            } else if (overlay.errorMessage) {
                const shownText = overlay.displayedBin
                    ? `Showing ${formatBinLabel(overlay.displayedBin.resolution, overlay.displayedBin.bin)} (stale)`
                    : 'No overlay';
                refs.badge.textContent = shownText;
                refs.badge.dataset.tone = 'error';
                refs.status.textContent = `Update failed: ${overlay.errorMessage}`;
                refs.error.hidden = false;
                refs.retry.element.hidden = false;
            } else if (overlay.displayedBin) {
                const shownLabel = formatBinLabel(overlay.displayedBin.resolution, overlay.displayedBin.bin);
                const count = overlay.eventCount ?? 0;
                if (overlay.durationMs !== undefined) refs.badge.title = `Updated in ${Math.round(overlay.durationMs)} ms`;
                refs.badge.textContent = count === 0
                    ? `${shownLabel} · 0 events`
                    : `${shownLabel} · ${count} events`;
                refs.badge.dataset.tone = count === 0 ? 'neutral' : 'accent';
                refs.error.hidden = true;
                refs.retry.element.hidden = true;
            } else {
                refs.badge.textContent = `Loading ${currentBinLabel}…`;
                refs.badge.dataset.tone = 'neutral';
                refs.error.hidden = true;
                refs.retry.element.hidden = true;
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

        for (const [id, row] of pulseRows) {
            row.element.setAttribute('aria-pressed', String(state.selectedPulseIds.has(id)));
        }

        if (latestState !== state) return;
        renderPlots(state);
    };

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
        offCamera?.();
        offRegions?.();
        unsubscribeView();
        unbindUrl();
        resolutionEvents.abort();
        plots.destroy();
        unbindTabs();
        releaseTools();
        beat.dispose();
        sort.dispose();
        raw.dispose();
        for (const row of pulseRows.values()) row.dispose();
        for (const { banner, retry } of mapCardRefs) {
            banner.dispose();
            retry.dispose();
            retry.element.remove();
        }
        similarityCityScopeSelect.removeEventListener('change', onSimilarityCityScopeChange);
        clearBeatFilters.removeEventListener('click', onClearBeatFilters);
        window.removeEventListener('keydown', onKeyDown);
    };
}
