import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import type { ScenarioDiffMetrics } from '../scenario';
import type { WorkspaceMode, ShadowsView } from './view';

/** Coordinate the map tools, drawers and the two meanings of the display sliders. */
export function bindWorkspace(app: ShadowsApp, controls: Controls, view: ShadowsView) {
    const {
        modeExplore,
        modeArea,
        modeScenario,
        displayPopover,
        toggleMonthly,
        inspectorDrawer,
        drawerTitle,
        closeInspector,
        areaView,
        scenarioView,
        monthlyPanel,
        closeMonthly,
        drawHint,
        displayMin,
        displayMax,
        displayMinCaption,
        displayMinLabel,
        displayMaxCaption,
        displayMaxLabel,
        drawPoly,
        clearRoi,
        addVacantLot,
        pickBuilding,
        scenarioMetrics,
    } = controls;
    const MODE_HINTS: Record<WorkspaceMode, string> = {
        explore: 'Select dates and hours below, then click Run to explore citywide shadows.',
        area: 'Draw a polygon to inspect area shadow statistics and contributing buildings.',
        scenario: 'Pick a building to change its height or demolish it and build on the cleared lot.',
    };

    const showHint = (message: string | null) => {
        drawHint.hidden = false;
        drawHint.textContent = message ?? MODE_HINTS[view.value.mode];
    };

    const clearMapTools = () => {
        drawPoly.setAttribute('aria-pressed', 'false');
        addVacantLot.setAttribute('aria-pressed', 'false');
        pickBuilding.setAttribute('aria-pressed', 'false');
        app.setRoiTool('none');
        app.setBuildingEditPickMode(false);
        showHint(null);
    };

    const applyMode = (mode: WorkspaceMode) => {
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

    const setMode = (mode: WorkspaceMode) => {
        if (view.value.mode === mode) {
            applyMode(mode);
            return;
        }
        view.set('mode', mode);
    };

    modeExplore.addEventListener('click', () => setMode('explore'));
    modeArea.addEventListener('click', () => setMode('area'));
    modeScenario.addEventListener('click', () => setMode('scenario'));
    closeInspector.addEventListener('click', () => setMode('explore'));

    const applyMonthlyOpen = (open: boolean) => {
        monthlyPanel.dataset.open = String(open);
        toggleMonthly.setAttribute('aria-pressed', String(open));
    };
    toggleMonthly.addEventListener('click', () => view.set('monthly', !view.value.monthly));
    closeMonthly.addEventListener('click', () => view.set('monthly', false));

    const syncRangeBounds = () => {
        const upper = Math.max(15, view.value.hours * 60);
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
        const removedMax = chosen
            ? Math.round(chosen.removedMax)
            : Math.max(1, Math.ceil(Math.max(diff.maxRemoved, 15)));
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
    const onRangeInput = () => {
        if (view.value.mode === 'scenario') {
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

    const clearImpact = () => {
        lastDiff = undefined;
        scenarioMetrics.hidden = true;
        scenarioMetrics.replaceChildren();
    };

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
        clearImpact();
        view.update({ roi: null, attr: false, impact: false }, { history: 'push', source: 'ui' });
    });

    view.onChange((next, prev) => {
        if (next.hours !== prev.hours && next.mode !== 'scenario') {
            syncRangeBounds();
        }
        if (next.mode !== prev.mode) {
            applyMode(next.mode);
        }
        if (next.monthly !== prev.monthly) {
            applyMonthlyOpen(next.monthly);
        }
    });
    // Apply initial URL-restored state
    if (view.value.mode !== 'explore') applyMode(view.value.mode);
    else syncRangeBounds();
    if (view.value.monthly) applyMonthlyOpen(true);

    return {
        clearMapTools,
        showHint,
        setMode,
        applyMode,
        applyMonthlyOpen,
        clearImpact,
        syncRangeBounds,
        syncImpactRangeBounds,
    };
}

export type Workspace = ReturnType<typeof bindWorkspace>;
