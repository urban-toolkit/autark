import type { ShadowsApp } from './app';
import { reportError } from '../../shared/ui';
import { readControls } from './ui/controls';
import { createView, editsCodec, roiCodec } from './ui/view';
import { bindWorkspace } from './ui/workspace';
import { bindPeriod } from './ui/period';
import { bindArea } from './ui/area';
import { bindMonthly } from './ui/monthly';
import { bindScenario } from './ui/scenario';
import { bindAnalysis } from './ui/analysis';

export interface ShadowsUiHandle {
    runInitialShadow: (onProgress?: (text: string) => void) => Promise<void>;
}

export function initUi(app: ShadowsApp): ShadowsUiHandle {
    const view = createView();
    const controls = readControls();
    const { startDate } = bindPeriod(controls, view);
    const workspace = bindWorkspace(app, controls, view);
    const area = bindArea(app, controls);
    const monthly = bindMonthly(app, controls);
    const scenario = bindScenario(app, controls, workspace);
    const restore = bindAnalysis(app, controls, view, workspace, area, scenario, startDate);
    const { clearImpact, applyMode, applyMonthlyOpen, showHint, setMode } = workspace;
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
                applyMonthlyOpen(snapshot.monthly);
            } finally {
                syncingFromUrl = false;
            }
            if (skippedIds.length) {
                scenarioStatus.textContent = `Ignored ${skippedIds.length} unknown building target${skippedIds.length === 1 ? '' : 's'} from URL.`;
            }
        }, onProgress);
    }

    view.onChange((next, prev, opts) => {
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
            } else if (next.cam !== prev.cam) {
                syncingFromUrl = true;
                try {
                    app.setCamera(next.cam);
                } finally {
                    syncingFromUrl = false;
                }
            }
        }
    });

    app.setCallbacks({
        onMetricsChange: (metrics, hasRoi) => {
            showHint(null);
            area.renderMetrics(metrics, hasRoi);
            if (hasRoi && !syncingFromUrl && view.value.mode === 'explore') {
                setMode('area');
            }
        },

        onMonthlyChange: monthly.render,
        onScenarioChange: (edits, selectedSourceId, geometryChanged) => {
            if (geometryChanged) {
                clearImpact();
                area.clearMetrics();
                monthly.clear();
            }
            scenario.renderEdits(edits, selectedSourceId);
            if (syncingFromUrl) return;
            try {
                if (editsCodec.format(edits) === editsCodec.format(view.value.edits)) return;
            } catch (error) {
                reportError(error);
                return;
            }
            view.update({ edits, impact: false, attr: false }, { history: 'push', source: 'scenario' });
        },
        onRoiChange: (ring) => {
            if (!syncingFromUrl) {
                try {
                    roiCodec.format(ring);
                } catch (error) {
                    reportError(error);
                    return;
                }
                clearImpact();
                view.update({ roi: ring, attr: false, impact: false }, { history: 'push', source: 'map' });
            }
        },
        onCameraEnd: (cam) => {
            if (!syncingFromUrl) view.set('cam', cam, { history: 'replace', source: 'map' });
        },
    });
    return {
        runInitialShadow: (onProgress) => restoreSnapshot(onProgress, false),
    };
}
