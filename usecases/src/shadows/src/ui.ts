import { bindUrl } from '@urban-toolkit/autk-ui';
import type { ShadowsApp } from './app';
import { readControls } from './ui/controls';
import { createView, editsCodec, roiCodec } from './ui/view';
import { bindWorkspace } from './ui/workspace';
import { bindPeriod } from './ui/period';
import { bindArea } from './ui/area';
import { bindMonthly } from './ui/monthly';
import { bindScenario } from './ui/scenario';
import { bindAnalysis } from './ui/analysis';

export interface ShadowsUiHandle {
    dispose(): void;
    runInitialShadow: (onProgress?: (text: string) => void) => Promise<void>;
}

export function initUi(app: ShadowsApp): ShadowsUiHandle {
    const view = createView();
    const unbindUrl = bindUrl(view, { part: 'hash' });
    const controls = readControls();
    const { dispose: releasePeriod } = bindPeriod(controls, view);
    const workspace = bindWorkspace(app, controls, view);
    const area = bindArea(app, controls, workspace, view);
    const monthly = bindMonthly(app, controls);
    const scenario = bindScenario(app, controls, workspace);
    const { restore, loadMonthly, dispose: releaseAnalysis } = bindAnalysis(app, controls, view, workspace, area, scenario, monthly);
    const { clearImpact, applyMode, showHint } = workspace;
    const { scenarioStatus } = controls;

    // Applying a snapshot also fires map callbacks. Suppress their URL writes during restoration.
    let syncingFromUrl = false;
    function restoreSnapshot(onProgress?: (text: string) => void, resetCamera = false) {
        return restore((snapshot) => {
            clearImpact();
            area.clearAttribution();
            let skippedIds: string[];
            syncingFromUrl = true;
            try {
                if (snapshot.cam || resetCamera) app.setCamera(snapshot.cam);
                app.setRoiPolygon(snapshot.roi);
                const editRes = app.setScenarioEdits(snapshot.edits);
                skippedIds = editRes.skippedIds;
                applyMode(snapshot.mode);
            } finally {
                syncingFromUrl = false;
            }
            if (skippedIds.length) {
                scenarioStatus.textContent = `Ignored ${skippedIds.length} unknown building target${skippedIds.length === 1 ? '' : 's'} from URL.`;
            }
        }, onProgress);
    }

    const off = view.onChange((next, prev, opts) => {
        if (opts.source === 'url') {
            const needsRecompute =
                next.date !== prev.date ||
                next.days !== prev.days ||
                next.time !== prev.time ||
                next.hours !== prev.hours ||
                next.metric !== prev.metric ||
                next.rule !== prev.rule ||
                next.roi !== prev.roi ||
                next.edits !== prev.edits ||
                next.attr !== prev.attr ||
                next.impact !== prev.impact;
            if (needsRecompute) {
                void restoreSnapshot(undefined, true);
                return;
            }
            if (next.mode === 'scenario' && !workspace.canEnterImpact()) {
                view.set('mode', 'area', { history: 'replace' });
            }
            if (next.cam !== prev.cam) {
                syncingFromUrl = true;
                try {
                    app.setCamera(next.cam);
                } finally {
                    syncingFromUrl = false;
                }
            }
        }
        if (next.monthly && !prev.monthly) loadMonthly();
    });

    app.setCallbacks({
        onMetricsChange: (_metrics, hasRoi) => {
            showHint(null);
            area.setAreaReady(hasRoi);
        },

        onMonthlyChange: monthly.render,
        onDrawingError: error => {
            workspace.finishTool();
            workspace.reportError(error);
        },
        onScenarioChange: (edits, selectedSourceId, geometryChanged) => {
            if (geometryChanged) {
                clearImpact();
                area.clearAttribution();
                monthly.clear();
            }
            if (!syncingFromUrl && (selectedSourceId || geometryChanged)) workspace.finishTool();
            scenario.renderEdits(edits, selectedSourceId, geometryChanged);
            if (selectedSourceId && !syncingFromUrl) workspace.showAnalysis();
            if (syncingFromUrl || !geometryChanged) return;
            try {
                if (editsCodec.format(edits) === editsCodec.format(view.value.edits)) return;
            } catch (error) {
                workspace.reportError(error);
                return;
            }
            view.update({ edits, impact: false, attr: false }, { history: 'push', source: 'scenario' });
        },
        onRoiChange: (ring) => {
            if (!syncingFromUrl) {
                try {
                    roiCodec.format(ring);
                } catch (error) {
                    workspace.reportError(error);
                    return;
                }
                workspace.finishTool();
                clearImpact();
                view.update({ roi: ring, attr: false, impact: false }, { history: 'push', source: 'map' });
            }
        },
        onCameraEnd: (cam) => {
            if (!syncingFromUrl) view.set('cam', cam, { history: 'replace', source: 'map' });
        },
    });
    return {
        dispose() {
            app.setCallbacks({});
            off();
            unbindUrl();
            releaseAnalysis();
            area.dispose();
            releasePeriod();
            workspace.dispose();
            monthly.dispose();
        },
        runInitialShadow: (onProgress) => restoreSnapshot(onProgress, false),
    };
}
