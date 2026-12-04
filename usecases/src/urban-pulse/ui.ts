import {
    formatBinLabel,
    getBinLabels,
    HEATMAP_PALETTE,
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

const COMPACT_RESOLUTION_LABELS: Record<PulseResolution, string> = {
    hour: 'Hour',
    dayOfWeek: 'Day',
    month: 'Month',
};

function selectionSignature(ids: ReadonlySet<string>): string {
    return Array.from(ids).sort().join(',');
}

export function initUi(app: UrbanPulseApp): () => void {
    const resolutionGroup = byId<HTMLElement>('resolutionTabs');
    const playBinBtn = byId<HTMLButtonElement>('playBin');
    const prevBinBtn = byId<HTMLButtonElement>('prevBin');
    const nextBinBtn = byId<HTMLButtonElement>('nextBin');
    const binRange = byId<HTMLInputElement>('binRange');
    const binSelect = byId<HTMLSelectElement>('binSelect');
    const binReadout = byId<HTMLElement>('binReadout');
    const legendBar = byId<HTMLElement>('densityLegendBar');
    const legendMax = byId<HTMLElement>('densityLegendMax');
    const overlaySummary = byId<HTMLElement>('overlaySummary');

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
    const beatFilters = byId<HTMLElement>('beatFilters');
    const clearBeatFilters = byId<HTMLButtonElement>('clearBeatFilters');
    const filtersByResolution = new Map<PulseResolution, Map<number, BeatState>>();

    const similarityScope = byId<HTMLElement>('similarityScope');
    const similarityCityScopeSelect = byId<HTMLSelectElement>('similarityCityScope');
    const similarityPlotHost = byId<HTMLElement>('similarityPlotHost');

    const pulseList = byId<HTMLElement>('pulseList');
    const clearSelectionBtn = byId<HTMLButtonElement>('clearSelectionBtn');
    const selectionCount = byId<HTMLElement>('selectionCount');

    const resolutionCols = Array.from(document.querySelectorAll<HTMLElement>('[data-res-col]'));

    const mapCardRefs = [0, 1].map((idx) => ({
        title: byId<HTMLElement>(`mapTitle${idx}`),
        meta: byId<HTMLElement>(`mapMeta${idx}`),
        badge: byId<HTMLElement>(`mapBadge${idx}`),
        status: byId<HTMLElement>(`mapStatus${idx}`),
        retryBtn: byId<HTMLButtonElement>(`mapRetry${idx}`),
        basemapToggle: byId<HTMLInputElement>(`mapBasemap${idx}`),
        overlayToggle: byId<HTMLInputElement>(`mapOverlay${idx}`),
        busyBanner: byId<HTMLElement>(`mapBusy${idx}`),
    }));

    legendBar.style.background = `linear-gradient(to right, ${HEATMAP_PALETTE.join(', ')})`;

    const plots = new UrbanPulsePlots(
        {
            rankHosts,
            beatHost,
            similarityHost: similarityPlotHost,
        },
        {
            onRankSelection: (pulseIds, resolution, brushActive) => app.setSelection(pulseIds, `rank:${resolution}`, brushActive),
            onHover: (pulseId, source) => app.setHoveredPulse(pulseId, source),
            onBeatClick: (pulseId, resolution, bin) => app.selectBeat(pulseId, resolution, bin),
            onSimilaritySelection: (pulseIds, brushActive) => app.setSelection(pulseIds, 'similarity', brushActive),
        },
    );

    let lastRenderedResolution: PulseResolution | undefined;
    let lastRankKey = '';
    let lastBeatKey = '';
    let lastSimilarityKey = '';
    let lastSelectionSig = '';
    let lastOverviewSig = '';
    let lastSearchReferenceSignature = '';
    let boundDatasetIds: string[] = [];
    let latestState: UrbanPulseStateSnapshot | undefined;
    let playTimer: number | undefined;

    const stopPlayback = (): void => {
        if (playTimer !== undefined) {
            window.clearInterval(playTimer);
            playTimer = undefined;
        }
        playBinBtn.setAttribute('aria-pressed', 'false');
        playBinBtn.innerHTML = '&#9654;';
        playBinBtn.title = 'Animate across time bins';
    };

    const togglePlayback = (): void => {
        if (playTimer !== undefined) {
            stopPlayback();
            return;
        }
        playBinBtn.setAttribute('aria-pressed', 'true');
        playBinBtn.innerHTML = '&#9646;&#9646;';
        playBinBtn.title = 'Pause animation';
        playTimer = window.setInterval(() => {
            app.stepBin(1);
        }, 750);
    };

    let activeTabPanel = 'rankPanel';

    const activateTab = (panelId: string): void => {
        activeTabPanel = panelId;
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

    for (const tab of monitorTabs) {
        tab.addEventListener('click', () => {
            if (tab.dataset.panel) activateTab(tab.dataset.panel);
        });
    }

    const onPrev = (): void => {
        stopPlayback();
        app.stepBin(-1);
    };
    const onNext = (): void => {
        stopPlayback();
        app.stepBin(1);
    };
    const onRangeInput = (): void => {
        stopPlayback();
        app.setBin(Number(binRange.value));
    };
    const onSelectChange = (): void => {
        stopPlayback();
        app.setBin(Number(binSelect.value));
    };
    const onClearSelection = (): void => app.clearSelection();
    const onBeatRawToggle = (): void => app.setUseRawBeatValues(beatScaleToggle.checked);

    const onKeyDown = (event: KeyboardEvent): void => {
        const target = event.target as HTMLElement | null;
        if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
            return;
        }
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            stopPlayback();
            app.stepBin(-1);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            stopPlayback();
            app.stepBin(1);
        }
    };

    playBinBtn.addEventListener('click', togglePlayback);
    prevBinBtn.addEventListener('click', onPrev);
    nextBinBtn.addEventListener('click', onNext);
    binRange.addEventListener('input', onRangeInput);
    binSelect.addEventListener('change', onSelectChange);
    clearSelectionBtn.addEventListener('click', onClearSelection);
    beatScaleToggle.addEventListener('change', onBeatRawToggle);
    window.addEventListener('keydown', onKeyDown);

    const onBeatTypeChange = (): void => { if (latestState) renderPlots(latestState); };
    const onBeatSortChange = (): void => { if (latestState) renderPlots(latestState); };
    const onSimilarityCityScopeChange = (): void => {
        app.setSimilarityCityScope?.(similarityCityScopeSelect.value as SimilarityCityScope);
    };
    const onClearBeatFilters = (): void => {
        if (!latestState) return;
        filtersByResolution.delete(latestState.resolution);
        renderPlots(latestState);
    };
    beatTypeSelect.addEventListener('change', onBeatTypeChange);
    beatSortSelect.addEventListener('change', onBeatSortChange);
    similarityCityScopeSelect.addEventListener('change', onSimilarityCityScopeChange);
    clearBeatFilters.addEventListener('click', onClearBeatFilters);

    const renderPlots = (state: UrbanPulseStateSnapshot): void => {
        const rankPanel = tabPanels.get('rankPanel');
        const simPanel = tabPanels.get('similarityPanel');

        // 1. Three simultaneous Rank scatterplots (rebuild only on data/resize/tab reveal).
        const rankKey = String(state.allPulses.length);
        if (rankPanel && !rankPanel.hidden && rankKey !== lastRankKey) {
            plots.renderRankPlots(
                state.allPulses,
                state.datasetLabels,
                state.overviewPulseIds,
            );
            lastRankKey = rankKey;
        }

        // 2. Full-width paper-faithful Pulse Beats for the active resolution.
        const filters = filtersByResolution.get(state.resolution) ?? new Map<number, BeatState>();
        const beatSort = beatSortSelect.value as BeatSortOrder;
        const beatPulses = visibleBeatPulses(state.allPulses, state.selectedPulseIds, state.resolution, filters, beatSort, state.similarityResult);
        const beatType = beatTypeSelect.value as BeatType;
        const distanceByPulseId = new Map(state.similarityResult?.matches.map(match => [match.pulse.id, match.distance]));
        beatFilters.replaceChildren();
        const filterLabels = { sig: 'Significant maximum', max: 'Local maximum only', none: 'Not a maximum' };
        getBinLabels(state.resolution).forEach((label, bin) => {
            const active = filters.get(bin);
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'beat-filter';
            button.dataset.state = active ?? 'inactive';
            button.dataset.current = String(bin === state.bin);
            button.setAttribute('aria-pressed', String(Boolean(active)));
            button.setAttribute('aria-label', `${label}: ${active ? filterLabels[active as keyof typeof filterLabels] : 'No filter'}. Click to cycle.`);
            button.title = button.getAttribute('aria-label')!;
            const period = document.createElement('span');
            period.textContent = state.resolution === 'hour' ? String(bin + 1) : label;
            const dot = document.createElement('span');
            dot.className = 'beat-filter-dot';
            dot.setAttribute('aria-hidden', 'true');
            button.append(period, dot);
            button.addEventListener('click', () => {
                const cycle: (BeatState | undefined)[] = [undefined, 'sig', 'max', 'none'];
                const next = cycle[(cycle.indexOf(active) + 1) % cycle.length];
                if (next) filters.set(bin, next);
                else filters.delete(bin);
                filtersByResolution.set(state.resolution, filters);
                if (latestState) renderPlots(latestState);
                (beatFilters.children[bin] as HTMLElement | undefined)?.focus();
            });
            beatFilters.append(button);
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
        if (simPanel && !simPanel.hidden && simKey !== lastSimilarityKey) {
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
    };

    const render = (state: UrbanPulseStateSnapshot): void => {
        latestState = state;
        const referenceSignature = selectionSignature(state.searchReferenceIds);
        if (referenceSignature !== lastSearchReferenceSignature) {
            lastSearchReferenceSignature = referenceSignature;
            if (state.searchReferenceIds.size > 0) activateTab('similarityPanel');
        }
        legendMax.textContent = `${state.heatmapConfig.maxCountDomain}+`;

        // Highlight active resolution column across both Rank and Beats trios.
        for (const col of resolutionCols) {
            col.dataset.activeRes = String(col.dataset.resCol === state.resolution);
        }

        if (boundDatasetIds.length === 0 && state.views.length > 0) {
            boundDatasetIds = state.views.map((v) => v.dataset.id);
            state.views.forEach((view, idx) => {
                const refs = mapCardRefs[idx];
                if (!refs) return;
                refs.basemapToggle.checked = view.basemapAvailable;
                refs.basemapToggle.addEventListener('change', () => {
                    const ok = app.setBasemapVisible(view.dataset.id, refs.basemapToggle.checked);
                    if (refs.basemapToggle.checked && !ok) {
                        refs.basemapToggle.checked = false;
                    }
                });
                refs.overlayToggle.addEventListener('change', () => {
                    app.setOverlayVisible(view.dataset.id, refs.overlayToggle.checked);
                });
                refs.retryBtn.addEventListener('click', () => {
                    app.retryOverlay(view.dataset.id);
                });
            });
        }

        if (resolutionGroup.childElementCount !== state.availableResolutions.length) {
            resolutionGroup.replaceChildren();
            for (const res of state.availableResolutions) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.dataset.resolution = res;
                btn.textContent = COMPACT_RESOLUTION_LABELS[res];
                btn.addEventListener('click', () => {
                    stopPlayback();
                    app.setResolution(res);
                });
                resolutionGroup.appendChild(btn);
            }
        }
        resolutionGroup.querySelectorAll<HTMLButtonElement>('button[data-resolution]').forEach((btn) => {
            const active = btn.dataset.resolution === state.resolution;
            btn.setAttribute('aria-pressed', String(active));
        });

        const labels = getBinLabels(state.resolution);
        if (lastRenderedResolution !== state.resolution) {
            binRange.min = '0';
            binRange.max = String(labels.length - 1);
            binSelect.replaceChildren();
            labels.forEach((label, idx) => {
                const option = document.createElement('option');
                option.value = String(idx);
                option.textContent = label;
                binSelect.appendChild(option);
            });
            lastRenderedResolution = state.resolution;
        }

        binRange.value = String(state.bin);
        binSelect.value = String(state.bin);
        const currentBinLabel = formatBinLabel(state.resolution, state.bin);
        binReadout.textContent = currentBinLabel;

        const summaryParts: string[] = [];
        state.views.forEach((view, idx) => {
            const refs = mapCardRefs[idx];
            if (!refs) return;
            const { dataset, overlay } = view;

            refs.title.textContent = dataset.label;
            refs.meta.textContent = `${dataset.timeZone}`;
            refs.overlayToggle.disabled = !overlay.available;
            refs.overlayToggle.checked = overlay.available && overlay.visible;
            refs.busyBanner.hidden = !overlay.busy;

            if (!overlay.available) {
                refs.badge.textContent = 'Overlay disabled';
                refs.badge.dataset.state = 'error';
                refs.status.textContent = overlay.disabledReason ?? 'Raw event data unavailable.';
                refs.status.hidden = false;
                refs.retryBtn.hidden = true;
                summaryParts.push(`${dataset.shortLabel}: off`);
            } else if (overlay.errorMessage) {
                const shownText = overlay.displayedBin
                    ? `Showing ${formatBinLabel(overlay.displayedBin.resolution, overlay.displayedBin.bin)} (stale)`
                    : 'No overlay';
                refs.badge.textContent = shownText;
                refs.badge.dataset.state = 'error';
                refs.status.textContent = `Update failed: ${overlay.errorMessage}`;
                refs.status.hidden = false;
                refs.retryBtn.hidden = false;
                summaryParts.push(`${dataset.shortLabel}: error`);
            } else if (overlay.displayedBin) {
                const shownLabel = formatBinLabel(overlay.displayedBin.resolution, overlay.displayedBin.bin);
                const count = overlay.eventCount ?? 0;
                const ms = overlay.durationMs !== undefined ? `${Math.round(overlay.durationMs)}ms` : '';
                refs.badge.textContent = count === 0
                    ? `${shownLabel} · 0 events`
                    : `${shownLabel} · ${count} events`;
                refs.badge.dataset.state = count === 0 ? 'empty' : 'ok';
                refs.status.hidden = true;
                refs.retryBtn.hidden = true;
                summaryParts.push(`${dataset.shortLabel}: ${count}${ms ? ` (${ms})` : ''}`);
            } else {
                refs.badge.textContent = `Loading ${currentBinLabel}…`;
                refs.badge.dataset.state = 'loading';
                refs.status.hidden = true;
                refs.retryBtn.hidden = true;
            }
        });
        overlaySummary.textContent = summaryParts.join(' · ');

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
        clearSelectionBtn.disabled = selectedCount === 0 && !state.overviewFilterActive && !state.similarityFilterActive;

        pulseList.replaceChildren();
        for (const view of state.views) {
            const group = document.createElement('div');
            group.className = 'pulse-group';

            const heading = document.createElement('h3');
            heading.className = 'pulse-group-title';
            heading.dataset.dataset = view.dataset.id;
            heading.textContent = `${view.dataset.label} (${view.pulses.length})`;
            group.appendChild(heading);

            const list = document.createElement('ul');
            list.className = 'pulse-items';

            for (const pulse of view.pulses) {
                const isSelected = state.selectedPulseIds.has(pulse.id);

                const li = document.createElement('li');
                li.className = 'pulse-item-row';

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'pulse-row';
                btn.setAttribute('aria-pressed', String(isSelected));
                btn.addEventListener('click', () => app.togglePulseSelection(pulse.id));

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

    const unsubscribe = app.subscribe(render);
    const unsubscribeHover = app.subscribeHover((pulseId, source) => {
        plots.setHover(pulseId, source);
    });

    return () => {
        stopPlayback();
        unsubscribe();
        unsubscribeHover();
        resizeObserver.disconnect();
        plots.destroy();
        playBinBtn.removeEventListener('click', togglePlayback);
        prevBinBtn.removeEventListener('click', onPrev);
        nextBinBtn.removeEventListener('click', onNext);
        binRange.removeEventListener('input', onRangeInput);
        binSelect.removeEventListener('change', onSelectChange);
        clearSelectionBtn.removeEventListener('click', onClearSelection);
        beatScaleToggle.removeEventListener('change', onBeatRawToggle);
        beatTypeSelect.removeEventListener('change', onBeatTypeChange);
        beatSortSelect.removeEventListener('change', onBeatSortChange);
        similarityCityScopeSelect.removeEventListener('change', onSimilarityCityScopeChange);
        clearBeatFilters.removeEventListener('click', onClearBeatFilters);
        window.removeEventListener('keydown', onKeyDown);
    };
}
