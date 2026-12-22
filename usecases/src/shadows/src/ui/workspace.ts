import { bindLayout } from './layout';
import type { SourceAttributionResult } from '../compute-attribution';
import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import type { ScenarioDiffMetrics } from '../scenario';
import type { WorkspaceMode, ShadowsView } from './view';

/** Coordinate the map tools, drawers and the two meanings of the display sliders. */
export function bindWorkspace(app: ShadowsApp, controls: Controls, view: ShadowsView) {
    const {
        modeExplore, modeArea, modeScenario, displayPanel, areaView, scenarioView, drawHint,
        displayMin, displayMax, displayMinCaption, displayMinLabel, displayMaxCaption, displayMaxLabel,
        drawPoly, clearRoi, addVacantLot, scenarioMetrics,
    } = controls;
    const errorMessage = document.getElementById('analysisError')!;
    function reportError(error: unknown) {
        errorMessage.textContent = error instanceof Error ? error.message : String(error);
        errorMessage.hidden = false;
    }
    function clearError() {
        errorMessage.hidden = true;
        errorMessage.textContent = '';
    }
    const cancelTool = document.getElementById('cancelTool')!;
    const toolActive = () => [drawPoly, addVacantLot].some(b => b.getAttribute('aria-pressed') === 'true');
    const inspector = document.getElementById('inspectorContent')!;
    const title = controls.inspectorDrawer.querySelector('.autk-drawer-title')!;
    const layout = bindLayout(controls, view, () => !toolActive());
    const titles: Record<WorkspaceMode, string> = { explore: 'City', area: 'Local', scenario: 'Impact' };
    const guide = document.getElementById('mapGuide')!;
    const showHint = (message: string | null) => {
        if (toolActive()) clearError();
        cancelTool.hidden = !toolActive();
        guide.hidden = !message && !toolActive();
        drawHint.textContent = message ?? '';
    };

    const clearMapTools = () => {
        drawPoly.setAttribute('aria-pressed', 'false');
        addVacantLot.setAttribute('aria-pressed', 'false');
        if (mode === 'scenario') app.setBuildingEditPickMode(true);
        else app.setRoiTool('none');
        showHint(null);
    };

    const finishTool = () => {
        if (!toolActive()) return;
        clearMapTools();
        layout.showAnalysis();
    };
    cancelTool.addEventListener('click', finishTool);
    function onKey(event: KeyboardEvent) {
        if (event.key !== 'Escape' || !toolActive()) return;
        event.preventDefault();
        event.stopPropagation();
        finishTool();
    }
    document.addEventListener('keydown', onKey, true);

    let mode: WorkspaceMode = 'explore';
    let attribution: SourceAttributionResult | undefined;
    // A geometry edit invalidates Overlap, but the current editor stays usable until the user leaves.
    const canEnterImpact = () => attribution?.rule === 'overlap' || mode === 'scenario';
    function updateImpactAccess() {
        controls.setReady('modeScenario', canEnterImpact());
        modeScenario.title = canEnterImpact() ? '' : 'Run Overlap in Local first';
    }
    function setAttribution(result: SourceAttributionResult | undefined) {
        if (!attribution && !result) return;
        attribution = result;
        updateImpactAccess();
        if (mode === 'explore') return;
        if (result) {
            app.showBuildingAttribution(result);
            displayPanel.hidden = true;
        } else if (mode !== 'scenario') {
            app.setAreaMaskActive(mode === 'area');
            syncRangeBounds();
        }
    }

    function applyMode(requested: WorkspaceMode) {
        const leavingCity = mode === 'explore';
        const next = requested === 'scenario' && !canEnterImpact() ? 'area' : requested;
        if (next !== mode && (mode === 'scenario' || next === 'scenario')) {
            app.setImpactReference(next === 'scenario' ? attribution : undefined);
        }
        mode = next;
        clearMapTools();
        modeExplore.setAttribute('aria-pressed', String(mode === 'explore'));
        modeArea.setAttribute('aria-pressed', String(mode === 'area'));
        modeScenario.setAttribute('aria-pressed', String(mode === 'scenario'));
        inspector.dataset.autkView = mode;
        title.textContent = titles[mode];
        document.getElementById('cityView')!.hidden = mode !== 'explore';
        areaView.hidden = mode !== 'area';
        scenarioView.hidden = mode !== 'scenario';
        updateImpactAccess();
        // Switching from Local to Impact keeps the existing thematic layer and its legend.
        if (mode !== 'explore' && attribution && !(comparing && mode === 'scenario')) {
            if (leavingCity || comparing) {
                app.setAreaMaskActive(true);
                app.showBuildingAttribution(attribution);
                comparing = false;
            }
            displayPanel.hidden = true;
            return;
        }
        const chosen = mode === 'scenario' && app.getScenarioDisplayRange();
        if (chosen && lastDiff && app.showScenarioDisplay()) syncImpactRangeBounds(lastDiff, chosen);
        else {
            if (mode !== 'scenario' || app.getPreviewDisplayRange()) app.setAreaMaskActive(mode === 'area');
            syncRangeBounds();
        }
    }

    function setMode(mode: WorkspaceMode) {
        if (view.value.mode === mode) applyMode(mode);
        else view.set('mode', mode);
        layout.showAnalysis();
    }
    modeExplore.addEventListener('click', () => setMode('explore'));
    modeArea.addEventListener('click', () => setMode('area'));
    modeScenario.addEventListener('click', () => setMode('scenario'));

    // The visible scale belongs to the completed result, even while editing the next query.
    let comparing = false;
    function syncRangeBounds() {
        comparing = false;
        const range = app.getPreviewDisplayRange();
        displayPanel.hidden = !range;
        if (!range) return;
        displayMin.min = '0';
        displayMin.max = displayMax.max = String(range.minutes);
        displayMin.step = displayMax.step = '5';
        displayMax.min = '5';
        displayMin.value = String(range.min);
        displayMax.value = String(range.max);
        displayMinCaption.textContent = 'Min';
        displayMinLabel.textContent = range.min + ' min';
        displayMaxCaption.textContent = 'Max';
        displayMaxLabel.textContent = range.max + ' min';
    }

    /** The comparison on the map, whose scale the sliders show in Impact. */
    let lastDiff: ScenarioDiffMetrics | undefined;
    /** Point the sliders at a comparison's scale: its own maxima, or the scale already chosen for it. */
    const syncImpactRangeBounds = (diff: ScenarioDiffMetrics, chosen?: { removedMax: number; addedMax: number }) => {
        comparing = true;
        displayPanel.hidden = false;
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
        displayMinCaption.textContent = 'Removed';
        displayMinLabel.textContent = `${removedMax} min`;
        displayMaxCaption.textContent = 'Added';
        displayMaxLabel.textContent = `${addedMax} min`;
    };
    const onRangeInput = () => {
        if (comparing) {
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
        syncRangeBounds();
        controls.setReady('compareScenario', view.value.edits.length > 0);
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
            layout.makeRoomForMap();
            showHint(matchMedia('(pointer: coarse)').matches ? 'Tap first point to finish.' : 'Double-click to finish.');
        }
    });

    clearRoi.addEventListener('click', () => {
        clearMapTools();
        app.setRoiPolygon(null);
        clearImpact();
        view.update({ roi: null, attr: false, impact: false }, { history: 'push', source: 'ui' });
    });

    const off = view.onChange((next, prev) => {
        if (next.mode !== prev.mode) applyMode(next.mode);
        if (next.monthly !== prev.monthly) layout.showMonthly(next.monthly);
    });
    applyMode(view.value.mode);

    return {
        clearError, reportError, clearMapTools, finishTool, showHint, applyMode, clearImpact, setAttribution, canEnterImpact,
        makeRoomForMap: layout.makeRoomForMap, showAnalysis: layout.showAnalysis,
        syncRangeBounds, syncImpactRangeBounds,
        dispose() {
            document.removeEventListener('keydown', onKey, true);
            off();
            layout.dispose();
        },
    };
}

export type Workspace = ReturnType<typeof bindWorkspace>;
