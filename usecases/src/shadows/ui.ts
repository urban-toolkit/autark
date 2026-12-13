import type { ShadowsApp } from './app';
import type { AttributionRule, SourceAttributionResult } from './engine/attribution';
import { ShadowAnalysisCharts } from './charts';
import {
    createMassingEditor,
    defaultMassingBlocks,
    totalMassingHeight,
    type MassingBlock,
} from '../shared/building-massing';
import { MONTH_LABELS, type RoiMetrics } from './engine/metrics';
import type { ScenarioDiffMetrics } from './engine/scenarios';
import { clearError, reportError } from '../shared/ui';

type WorkspaceMode = 'explore' | 'area' | 'scenario';

function formatArea(areaM2: number): string {
    return areaM2 >= 10_000 ? `${(areaM2 / 10_000).toFixed(2)} ha` : `${Math.round(areaM2).toLocaleString()} m²`;
}

function renderKpiTiles(container: HTMLElement, tiles: Array<{ label: string; value: string; tone?: 'loss' | 'gain' }>): void {
    container.hidden = false;
    container.innerHTML = tiles
        .map((t) => `<div class="kpi-tile${t.tone ? ` ${t.tone}` : ''}"><span>${t.label}</span><strong>${t.value}</strong></div>`)
        .join('');
}

function renderMetricsBox(box: HTMLElement, metrics: RoiMetrics | null): void {
    if (!metrics) {
        box.hidden = true;
        box.innerHTML = '';
        return;
    }
    renderKpiTiles(box, [
        { label: 'Area', value: formatArea(metrics.totalAreaM2) },
        {
            label: metrics.mode === 'instant' ? 'Shadowed' : 'Weighted shadow',
            value: `${formatArea(metrics.shadowedAreaM2)} (${(metrics.shadowFraction * 100).toFixed(1)}%)`,
        },
        {
            label: metrics.mode === 'instant' ? 'Mean occupancy' : 'Mean duration',
            value: metrics.mode === 'instant' ? `${(metrics.meanValue * 100).toFixed(1)}%` : `${metrics.meanValue.toFixed(1)} min`,
        },
        {
            label: metrics.mode === 'instant' ? 'Max occupancy' : 'Max duration',
            value: metrics.mode === 'instant' ? `${(metrics.maxValue * 100).toFixed(0)}%` : `${metrics.maxValue.toFixed(1)} min`,
        },
    ]);
}

export function initUi(app: ShadowsApp): void {
    // Top bar: pure mode switcher (Explore · Area · Scenario) & utility pills
    const modeExplore = document.querySelector<HTMLButtonElement>('#modeExplore')!;
    const modeArea = document.querySelector<HTMLButtonElement>('#modeArea')!;
    const modeScenario = document.querySelector<HTMLButtonElement>('#modeScenario')!;
    const displayPopover = document.querySelector<HTMLElement>('#displayPopover')!;
    const toggleMonthly = document.querySelector<HTMLButtonElement>('#toggleMonthly')!;

    // Inspector & separate Monthly panel
    const inspectorDrawer = document.querySelector<HTMLElement>('#inspectorDrawer')!;
    const drawerTitle = document.querySelector<HTMLElement>('#drawerTitle')!;
    const closeInspector = document.querySelector<HTMLButtonElement>('#closeInspector')!;
    const areaView = document.querySelector<HTMLElement>('#areaView')!;
    const scenarioView = document.querySelector<HTMLElement>('#scenarioView')!;
    const monthlyPanel = document.querySelector<HTMLElement>('#monthlyPanel')!;
    const closeMonthly = document.querySelector<HTMLButtonElement>('#closeMonthly')!;

    // Floating hints & progress banner
    const drawHint = document.querySelector<HTMLElement>('#drawHint')!;
    const computeBanner = document.querySelector<HTMLElement>('#computeBanner')!;
    const computeBannerText = document.querySelector<HTMLElement>('#computeBannerText')!;
    const cancel = document.querySelector<HTMLButtonElement>('#cancelShadow')!;

    // Bottom solar time dock (3 separated parts: Dates · Hours · Metric + Run)
    const periodPreset = document.querySelector<HTMLSelectElement>('#periodPreset')!;
    const startDate = document.querySelector<HTMLInputElement>('#startDate')!;
    const days = document.querySelector<HTMLInputElement>('#shadowDays')!;
    const windowPreset = document.querySelector<HTMLSelectElement>('#windowPreset')!;
    const startTime = document.querySelector<HTMLInputElement>('#startTime')!;
    const hours = document.querySelector<HTMLInputElement>('#shadowHours')!;
    const metric = document.querySelector<HTMLSelectElement>('#shadowMetric')!;
    const metricButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#metricSegmented button'));
    const compute = document.querySelector<HTMLButtonElement>('#computeInstant')!;

    const getLocalDateTime = (): string => `${startDate.value || '2024-06-21'}T${startTime.value || '13:00'}`;

    // Display range sliders (in top-right Display popover)
    const displayMin = document.querySelector<HTMLInputElement>('#displayMin')!;
    const displayMax = document.querySelector<HTMLInputElement>('#displayMax')!;
    const displayMinCaption = document.querySelector<HTMLElement>('#displayMinCaption')!;
    const displayMinLabel = document.querySelector<HTMLElement>('#displayMinLabel')!;
    const displayMaxCaption = document.querySelector<HTMLElement>('#displayMaxCaption')!;
    const displayMaxLabel = document.querySelector<HTMLElement>('#displayMaxLabel')!;

    // Area view controls (inside Inspector)
    const drawPoly = document.querySelector<HTMLButtonElement>('#drawRoiPoly')!;
    const clearRoi = document.querySelector<HTMLButtonElement>('#clearRoi')!;
    const metricsBox = document.querySelector<HTMLElement>('#roiMetrics')!;
    const status = document.querySelector<HTMLElement>('#instantStatus')!;
    const attributionSection = document.querySelector<HTMLElement>('#attributionSection')!;
    const attributionRule = document.querySelector<HTMLSelectElement>('#attributionRule')!;
    const runAttribution = document.querySelector<HTMLButtonElement>('#runAttribution')!;
    const attributionList = document.querySelector<HTMLElement>('#attributionList')!;

    // Scenario view controls (inside Inspector)
    const scenarioBlocksHost = document.querySelector<HTMLElement>('#scenarioBlocks')!;
    const addScenarioBlock = document.querySelector<HTMLButtonElement>('#addScenarioBlock')!;
    const addVacantLot = document.querySelector<HTMLButtonElement>('#addVacantLot')!;
    const pickBuilding = document.querySelector<HTMLButtonElement>('#pickBuilding')!;
    const selectedBuildingActions = document.querySelector<HTMLElement>('#selectedBuildingActions')!;
    const selectedBuildingId = document.querySelector<HTMLElement>('#selectedBuildingId')!;
    const resizeHeightLabel = document.querySelector<HTMLElement>('#resizeHeightLabel')!;
    const demolishSelected = document.querySelector<HTMLButtonElement>('#demolishSelected')!;
    const replaceSelected = document.querySelector<HTMLButtonElement>('#replaceSelected')!;
    const scenarioEditsList = document.querySelector<HTMLElement>('#scenarioEditsList')!;
    const resetScenario = document.querySelector<HTMLButtonElement>('#resetScenario')!;
    const compareScenario = document.querySelector<HTMLButtonElement>('#compareScenario')!;
    const scenarioStatus = document.querySelector<HTMLElement>('#scenarioStatus')!;
    const scenarioMetrics = document.querySelector<HTMLElement>('#scenarioMetrics')!;

    // Separate Monthly panel controls
    const toggleWeights = document.querySelector<HTMLButtonElement>('#toggleWeights')!;
    const weightsDrawer = document.querySelector<HTMLElement>('#weightsDrawer')!;
    const runMonthly = document.querySelector<HTMLButtonElement>('#runMonthly')!;
    const monthlyStatus = document.querySelector<HTMLElement>('#monthlyStatus')!;
    const areaHost = document.querySelector<HTMLElement>('#areaChartHost')!;
    const scoreHost = document.querySelector<HTMLElement>('#scoreChartHost')!;
    const weightsGrid = document.querySelector<HTMLElement>('#monthlyWeightsGrid')!;

    const charts = new ShadowAnalysisCharts(areaHost, scoreHost);
    /** The running computation, which Cancel aborts. Only one runs at a time: setBusy disables every run button. */
    let controller: AbortController | undefined;
    /** Ends a run, unless another has taken over meanwhile. */
    const finish = (run: AbortController) => {
        if (controller !== run) return;
        setBusy(false);
        controller = undefined;
    };
    const STALE = 'The buildings changed during the run; run it again.';
    let currentMode: WorkspaceMode = 'explore';

    const MODE_HINTS: Record<WorkspaceMode, string> = {
        explore: 'Select dates and hours below, then click Run to explore citywide shadows.',
        area: 'Draw a polygon to inspect area shadow statistics and contributing buildings.',
        scenario: 'Add, demolish, or resize buildings to compare proposed shadow impact.',
    };

    const showHint = (message: string | null) => {
        drawHint.hidden = false;
        drawHint.textContent = message ?? MODE_HINTS[currentMode];
    };

    const setBusy = (busy: boolean, text = 'Computing GPU shadows…') => {
        compute.disabled = busy;
        runMonthly.disabled = busy;
        compareScenario.disabled = busy;
        runAttribution.disabled = busy;
        computeBanner.hidden = !busy;
        computeBannerText.textContent = text;
        cancel.disabled = !busy;
    };

    const clearMapTools = () => {
        drawPoly.setAttribute('aria-pressed', 'false');
        addVacantLot.setAttribute('aria-pressed', 'false');
        pickBuilding.setAttribute('aria-pressed', 'false');
        app.setRoiTool('none');
        app.setBuildingEditPickMode(false);
        showHint(null);
    };

    const setMode = (mode: WorkspaceMode) => {
        currentMode = mode;
        clearMapTools();
        modeExplore.setAttribute('aria-pressed', String(mode === 'explore'));
        modeArea.setAttribute('aria-pressed', String(mode === 'area'));
        modeScenario.setAttribute('aria-pressed', String(mode === 'scenario'));

        areaView.hidden = mode !== 'area';
        scenarioView.hidden = mode !== 'scenario';
        if (mode !== 'scenario') syncRangeBounds();
        else {
            // Back in Impact, the sliders scale the comparison again, not the City preview.
            const chosen = app.getScenarioDisplayRange();
            if (chosen && lastDiff) syncImpactRangeBounds(lastDiff, chosen);
        }

        if (mode === 'explore') {
            const hasOverlay = app.setAreaMaskActive(false);
            displayPopover.hidden = !hasOverlay;
            inspectorDrawer.dataset.open = 'false';
        } else if (mode === 'area') {
            const hasOverlay = app.setAreaMaskActive(true);
            displayPopover.hidden = !hasOverlay;
            drawerTitle.textContent = 'Local Analysis';
            inspectorDrawer.dataset.open = 'true';
        } else {
            drawerTitle.textContent = 'Impact Analysis';
            inspectorDrawer.dataset.open = 'true';
        }
    };

    modeExplore.addEventListener('click', () => setMode('explore'));
    modeArea.addEventListener('click', () => setMode('area'));
    modeScenario.addEventListener('click', () => setMode('scenario'));
    closeInspector.addEventListener('click', () => setMode('explore'));

    const setMonthlyOpen = (open: boolean) => {
        monthlyPanel.dataset.open = String(open);
        toggleMonthly.setAttribute('aria-pressed', String(open));
    };
    toggleMonthly.addEventListener('click', () => setMonthlyOpen(monthlyPanel.dataset.open !== 'true'));
    closeMonthly.addEventListener('click', () => setMonthlyOpen(false));

    // Area polygon drawing (lives inside Area inspector)
    drawPoly.addEventListener('click', () => {
        const togglingOff = drawPoly.getAttribute('aria-pressed') === 'true';
        clearMapTools();
        if (!togglingOff) {
            drawPoly.setAttribute('aria-pressed', 'true');
            app.setRoiTool('polygon');
            showHint('Click polygon vertices on the map · double-click or Enter to finish (Esc cancels)');
        }
    });

    clearRoi.addEventListener('click', () => {
        clearMapTools();
        app.setRoiPolygon(null);
    });

    // Period & time-of-day presets
    const PERIOD_PRESETS: Record<string, { date: string; days: number }> = {
        'solstice-summer': { date: '2024-06-21', days: 1 },
        'equinox-autumn': { date: '2024-09-22', days: 1 },
        'solstice-winter': { date: '2024-12-21', days: 1 },
        'equinox-spring': { date: '2024-03-20', days: 1 },
        'season-spring': { date: '2024-03-20', days: 90 },
        'season-summer': { date: '2024-06-21', days: 90 },
        'season-autumn': { date: '2024-09-22', days: 90 },
        'season-winter': { date: '2024-12-21', days: 90 },
        'full-year': { date: '2024-01-01', days: 366 }, // 2024 is a leap year
    };
    const WINDOW_PRESETS: Record<string, { clock: string; hours: number }> = {
        morning: { clock: '08:00', hours: 4 },
        midday: { clock: '11:00', hours: 3 },
        afternoon: { clock: '13:00', hours: 4 },
        'daylight-8h': { clock: '08:00', hours: 8 },
        'full-day': { clock: '06:00', hours: 14 },
    };

    const syncRangeBounds = () => {
        const upper = Math.max(15, Number(hours.value || 1) * 60);
        displayMin.min = '0';
        displayMin.max = String(upper);
        displayMin.step = '5';
        displayMax.min = '5';
        displayMax.max = String(upper);
        displayMax.step = '5';
        displayMin.value = '0';
        displayMax.value = String(upper);
        displayMinCaption.textContent = 'Min';
        displayMinLabel.textContent = '0 min';
        displayMaxCaption.textContent = 'Max';
        displayMaxLabel.textContent = `${upper} min`;
    };

    /** The comparison on the map, whose scale the sliders show in Impact. */
    let lastDiff: ScenarioDiffMetrics | undefined;
    /** Point the sliders at a comparison's scale: its own maxima, or the scale already chosen for it. */
    const syncImpactRangeBounds = (diff: ScenarioDiffMetrics, chosen?: { removedMax: number; addedMax: number }) => {
        lastDiff = diff;
        const removedMax = chosen ? Math.round(chosen.removedMax) : Math.max(1, Math.ceil(Math.max(diff.maxRemoved, 15)));
        const addedMax = chosen ? Math.round(chosen.addedMax) : Math.max(1, Math.ceil(Math.max(diff.maxAdded, 15)));
        displayMin.min = '1';
        displayMin.max = String(Math.max(60, removedMax * 2));
        displayMin.step = '1';
        displayMin.value = String(removedMax);
        displayMax.min = '1';
        displayMax.max = String(Math.max(60, addedMax * 2));
        displayMax.step = '1';
        displayMax.value = String(addedMax);
        displayMinCaption.textContent = 'Blue max';
        displayMinLabel.textContent = `${removedMax} min`;
        displayMaxCaption.textContent = 'Red max';
        displayMaxLabel.textContent = `${addedMax} min`;
    };
    syncRangeBounds();

    periodPreset.addEventListener('change', () => {
        const spec = PERIOD_PRESETS[periodPreset.value];
        if (!spec) return;
        startDate.value = spec.date;
        days.value = String(spec.days);
    });

    windowPreset.addEventListener('change', () => {
        const spec = WINDOW_PRESETS[windowPreset.value];
        if (!spec) return;
        startTime.value = spec.clock;
        hours.value = String(spec.hours);
        if (currentMode !== 'scenario') syncRangeBounds();
    });

    startDate.addEventListener('change', () => { periodPreset.value = 'custom'; });
    days.addEventListener('change', () => { periodPreset.value = 'custom'; });
    startTime.addEventListener('change', () => { windowPreset.value = 'custom'; });
    hours.addEventListener('change', () => {
        windowPreset.value = 'custom';
        if (currentMode !== 'scenario') syncRangeBounds();
    });

    metricButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            const val = btn.dataset.metric === 'continuous' ? 'continuous' : 'gross';
            metric.value = val;
            metricButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
        });
    });

    const onRangeInput = () => {
        if (currentMode === 'scenario') {
            const removedMax = Math.max(1, Number(displayMin.value));
            const addedMax = Math.max(1, Number(displayMax.value));
            displayMinLabel.textContent = `${removedMax} min`;
            displayMaxLabel.textContent = `${addedMax} min`;
            app.setScenarioDisplayRange(removedMax, addedMax);
            return;
        }
        const lo = Number(displayMin.value);
        const hi = Math.max(lo, Number(displayMax.value));
        if (hi !== Number(displayMax.value)) displayMax.value = String(hi);
        displayMinLabel.textContent = `${lo} min`;
        displayMaxLabel.textContent = `${hi} min`;
        app.setDisplayRange(lo, hi);
    };
    displayMin.addEventListener('input', onRangeInput);
    displayMax.addEventListener('input', onRangeInput);

    // Monthly weight inputs
    const currentWeights = [...app.getMonthlyWeights()];
    MONTH_LABELS.forEach((label, idx) => {
        const wrapper = document.createElement('label');
        wrapper.textContent = label;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '-1';
        input.max = '1';
        input.step = '0.25';
        input.value = String(currentWeights[idx]);
        input.addEventListener('change', () => {
            currentWeights[idx] = Math.max(-1, Math.min(1, Number(input.value) || 0));
            input.value = String(currentWeights[idx]);
            app.setMonthlyWeights(currentWeights);
        });
        wrapper.appendChild(input);
        weightsGrid.appendChild(wrapper);
    });

    toggleWeights.addEventListener('click', () => {
        const open = weightsDrawer.hidden;
        weightsDrawer.hidden = !open;
        toggleWeights.setAttribute('aria-pressed', String(open));
    });

    // App callbacks
    app.setCallbacks({
        onMetricsChange: (metrics, hasRoi) => {
            drawPoly.setAttribute('aria-pressed', 'false');
            showHint(null);
            clearRoi.disabled = !hasRoi;
            attributionSection.hidden = !hasRoi;
            if (!hasRoi) {
                attributionList.hidden = true;
                attributionList.innerHTML = '';
                app.highlightBuildingSource(null);
            }
            renderMetricsBox(metricsBox, metrics);
            displayPopover.hidden = metrics === null;
            if (hasRoi && currentMode === 'explore') {
                setMode('area');
            }
        },
        onMonthlyChange: (samples, totalScore) => {
            charts.update(samples);
            const sign = totalScore >= 0 ? '+' : '−';
            monthlyStatus.textContent = `Annual net score: ${sign}${Math.abs(totalScore / 10_000).toFixed(2)} signed ha.`;
        },
        onScenarioChange: (edits, selectedSourceId) => {
            addVacantLot.setAttribute('aria-pressed', 'false');
            if (!selectedSourceId) showHint(null);
            selectedBuildingActions.hidden = !selectedSourceId;
            if (selectedSourceId) selectedBuildingId.textContent = `#${selectedSourceId}`;
            resetScenario.disabled = edits.length === 0;
            scenarioEditsList.hidden = edits.length === 0;
            scenarioEditsList.innerHTML = edits.map((edit) => {
                if (edit.kind === 'add') return `<span class="edit-chip">+ Added ${edit.heightMeters}m</span>`;
                if (edit.kind === 'demolish') return `<span class="edit-chip">− Demolished #${edit.sourceId}</span>`;
                return `<span class="edit-chip">↕ #${edit.sourceId} → ${edit.heightMeters}m</span>`;
            }).join('');
            scenarioStatus.textContent = edits.length
                ? `${edits.length} edit${edits.length === 1 ? '' : 's'} ready to compare against baseline.`
                : '0 edits on baseline.';
        },
    });

    const syncHeightLabel = (blocks: readonly MassingBlock[]) => {
        const total = Math.max(1, Math.round(totalMassingHeight(blocks)));
        resizeHeightLabel.textContent = String(total);
    };
    const scenarioMassing = createMassingEditor(
        scenarioBlocksHost,
        addScenarioBlock,
        defaultMassingBlocks(80),
        syncHeightLabel,
    );
    syncHeightLabel(scenarioMassing.readBlocks());

    // Attribution rendering
    const renderAttribution = (res: SourceAttributionResult) => {
        attributionList.hidden = false;
        attributionList.innerHTML = '';
        const note = document.createElement('div');
        note.className = 'attribution-rule-note';
        const sumPct = res.unionShadowedAreaM2 > 0
            ? `${((res.sumAttributedAreaM2 / res.unionShadowedAreaM2) * 100).toFixed(0)}% of union`
            : '0%';
        note.textContent = `${res.contributions.length} buildings · ${sumPct}`;
        attributionList.appendChild(note);
        if (!res.contributions.length) {
            const empty = document.createElement('p');
            empty.className = 'muted-note';
            empty.textContent = 'No casting buildings in this window.';
            attributionList.appendChild(empty);
            return;
        }
        const maxArea = res.contributions[0].weightedAreaM2 || 1;
        for (const item of res.contributions.slice(0, 8)) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'attribution-row';
            const pctWidth = Math.max(4, Math.round((item.weightedAreaM2 / maxArea) * 100));
            btn.innerHTML = `<span>#${item.sourceId}</span>`
                + `<div class="attribution-bar-track"><div class="attribution-bar-fill" style="width:${pctWidth}%"></div></div>`
                + `<span class="attribution-val">${formatArea(item.weightedAreaM2)}</span>`;
            btn.addEventListener('click', () => app.highlightBuildingSource(item.sourceId));
            attributionList.appendChild(btn);
        }
    };

    runAttribution.addEventListener('click', async () => {
        const run = controller = new AbortController();
        setBusy(true, 'Analyzing shadow contributors…');
        clearError();
        try {
            const hrs = Number(hours.value);
            const numDays = Number(days.value);
            const rule = attributionRule.value === 'nearest' ? 'nearest' : 'overlap' as AttributionRule;
            const res = await app.computeRoiAttribution(getLocalDateTime(), hrs, numDays, rule, {
                signal: run.signal,
                onProgress: (c, t) => {
                    computeBannerText.textContent = `Contributors: ${c}/${t} sun directions…`;
                },
                onPhase: (msg) => { computeBannerText.textContent = msg; },
            });
            if (!res) {
                status.textContent = STALE;
                return;
            }
            renderAttribution(res);
            displayPopover.hidden = true;
            status.textContent = `${res.contributions.length} buildings contribute to ${formatArea(res.unionShadowedAreaM2)} union shadow.`;
        } catch (error) {
            if (run.signal.aborted) status.textContent = 'Analysis canceled.';
            else {
                status.textContent = error instanceof Error ? error.message : String(error);
                reportError(error);
            }
        } finally {
            finish(run);
        }
    });

    // Scenario actions
    const renderScenarioDiff = (diff: ScenarioDiffMetrics) => {
        const sign = diff.netAreaDeltaM2 >= 0 ? '+' : '−';
        renderKpiTiles(scenarioMetrics, [
            {
                label: 'Net change',
                value: `${sign}${formatArea(Math.abs(diff.netAreaDeltaM2))}`,
                tone: diff.netAreaDeltaM2 > 0 ? 'loss' : diff.netAreaDeltaM2 < 0 ? 'gain' : undefined,
            },
            { label: 'Added shadow', value: `+${formatArea(diff.addedAreaM2)}`, tone: 'loss' },
            { label: 'Removed shadow', value: `−${formatArea(diff.removedAreaM2)}`, tone: 'gain' },
            { label: '>30 / >60 min/day', value: `${formatArea(diff.affectedOver30MinM2)} / ${formatArea(diff.affectedOver60MinM2)}` },
        ]);
    };

    addVacantLot.addEventListener('click', () => {
        const togglingOff = addVacantLot.getAttribute('aria-pressed') === 'true';
        clearMapTools();
        if (!togglingOff) {
            const blocks = scenarioMassing.readBlocks();
            const h = Math.round(totalMassingHeight(blocks));
            addVacantLot.setAttribute('aria-pressed', 'true');
            app.startVacantLotDraw(blocks);
            showHint(`Draw footprint for ${h} m building (${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'}) · double-click or Enter to place`);
        }
    });

    pickBuilding.addEventListener('click', () => {
        const togglingOff = pickBuilding.getAttribute('aria-pressed') === 'true';
        clearMapTools();
        if (!togglingOff) {
            pickBuilding.setAttribute('aria-pressed', 'true');
            app.setBuildingEditPickMode(true);
            showHint('Click any 3D building on the map to demolish or replace with your blocks');
        }
    });

    demolishSelected.addEventListener('click', () => {
        const id = app.getSelectedBuildingSourceId();
        if (!id) return;
        clearMapTools();
        app.addScenarioEdit({ kind: 'demolish', sourceId: id });
    });

    replaceSelected.addEventListener('click', () => {
        const id = app.getSelectedBuildingSourceId();
        if (!id) return;
        const blocks = scenarioMassing.readBlocks();
        clearMapTools();
        app.addScenarioEdit({
            kind: 'replace',
            sourceId: id,
            heightMeters: totalMassingHeight(blocks),
            blocks,
        });
    });

    resetScenario.addEventListener('click', () => {
        clearMapTools();
        scenarioMetrics.hidden = true;
        scenarioMetrics.innerHTML = '';
        app.resetScenarioEdits();
    });

    cancel.addEventListener('click', () => {
        controller?.abort();
        cancel.disabled = true;
        computeBannerText.textContent = 'Canceling after current step…';
    });

    // Primary shadow run
    compute.addEventListener('click', async () => {
        const run = controller = new AbortController();
        setBusy(true, 'Computing citywide GPU shadows…');
        clearError();
        try {
            if (!startDate.value || !startTime.value) throw new Error('Choose a local start date and time.');
            syncRangeBounds();
            const options = {
                signal: run.signal,
                onProgress: (completed: number, total: number) => {
                    computeBannerText.textContent = `GPU shadow: ${completed}/${total} samples…`;
                },
                onPhase: (msg: string) => { computeBannerText.textContent = msg; },
            };
            const result = await app.showAccrualPreview(
                getLocalDateTime(),
                Number(hours.value),
                Number(days.value),
                metric.value === 'continuous' ? 'continuous' : 'gross',
                options,
            );
            status.textContent = result ?? STALE;
        } catch (error) {
            if (run.signal.aborted) status.textContent = 'Calculation canceled.';
            else {
                status.textContent = error instanceof Error ? error.message : String(error);
                reportError(error);
            }
        } finally {
            finish(run);
        }
    });

    // Scenario comparison
    compareScenario.addEventListener('click', async () => {
        const run = controller = new AbortController();
        setBusy(true, 'Comparing proposed vs baseline…');
        clearError();
        try {
            const mode = metric.value === 'continuous' ? 'continuous' : 'gross';
            const hrs = Number(hours.value);
            const numDays = Number(days.value);
            const diff = await app.compareScenario(getLocalDateTime(), hrs, numDays, mode, {
                signal: run.signal,
                onProgress: (stage, c, t) => {
                    computeBannerText.textContent = `Scenario (${stage}): ${c}/${t} samples…`;
                },
                onPhase: (msg) => { computeBannerText.textContent = msg; },
            });
            if (diff) {
                renderScenarioDiff(diff);
                syncImpactRangeBounds(diff);
                displayPopover.hidden = false;
                scenarioStatus.textContent = 'Red = added shadow · Blue = removed shadow. Use the color range sliders to scale each independently.';
            } else scenarioStatus.textContent = STALE;
        } catch (error) {
            if (run.signal.aborted) scenarioStatus.textContent = 'Comparison canceled.';
            else {
                scenarioStatus.textContent = error instanceof Error ? error.message : String(error);
                reportError(error);
            }
        } finally {
            finish(run);
        }
    });

    // 12-month profile
    runMonthly.addEventListener('click', async () => {
        const run = controller = new AbortController();
        setBusy(true, 'Computing 12-month profile…');
        clearError();
        try {
            const year = Number((startDate.value || '2024-06-21').slice(0, 4)) || 2024;
            const clock = startTime.value || '08:00';
            const hrs = Math.max(1, Math.min(24, Number(hours.value) || 8));
            const profile = await app.computeMonthlyProfile(year, clock, hrs, {
                signal: run.signal,
                onProgress: (m, total) => {
                    computeBannerText.textContent = `Monthly profile: month ${m}/${total}…`;
                },
            });
            if (!profile) monthlyStatus.textContent = STALE;
        } catch (error) {
            if (run.signal.aborted) monthlyStatus.textContent = 'Monthly profile canceled.';
            else {
                monthlyStatus.textContent = error instanceof Error ? error.message : String(error);
                reportError(error);
            }
        } finally {
            finish(run);
        }
    });
}
