import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import { Latest, type Current } from '@urban-toolkit/autk-ui';
import { clearError, reportError } from '../../../shared/ui';
import type { ShadowsView } from './view';
import type { Workspace } from './workspace';
import { formatArea, type bindArea } from './area';
import type { bindScenario } from './scenario';

type Snapshot = ShadowsView['value'];
interface Run {
    snapshot: Snapshot;
    current: Current;
    progress: (text: string) => void;
}

/** Button clicks and shared links use the same operations and cancellation gate. */
export function bindAnalysis(
    app: ShadowsApp,
    controls: Controls,
    view: ShadowsView,
    workspace: Workspace,
    area: ReturnType<typeof bindArea>,
    scenario: ReturnType<typeof bindScenario>,
    startDate: HTMLInputElement,
) {
    const {
        displayPopover,
        computeBanner,
        computeBannerText,
        cancel,
        startTime,
        compute,
        status,
        runAttribution,
        compareScenario,
        scenarioStatus,
        runMonthly,
        monthlyStatus,
    } = controls;
    /** The running computation, which Cancel aborts. Only one runs at a time: setBusy disables every run button. */
    const activeRun = new Latest();
    let activeCurrent: Current | undefined;
    const STALE = 'The buildings changed during the run; run it again.';
    const setBusy = (busy: boolean, text = 'Computing GPU shadows…') => {
        compute.disabled = busy;
        runMonthly.disabled = busy;
        compareScenario.disabled = busy;
        runAttribution.disabled = busy;
        computeBanner.hidden = !busy;
        computeBannerText.textContent = text;
        cancel.disabled = !busy;
    };

    cancel.addEventListener('click', () => {
        activeRun.cancel();
        cancel.disabled = true;
        computeBannerText.textContent = 'Canceling after current step…';
    });

    async function run(
        title: string,
        output: HTMLElement,
        canceled: string,
        execute: (run: Run) => Promise<void>,
        onProgress?: (text: string) => void,
    ) {
        const current = activeRun.start();
        activeCurrent = current;
        if (!onProgress) setBusy(true, title);
        clearError();
        const progress = (text: string) => {
            if (!current()) return;
            if (onProgress) onProgress(text);
            else computeBannerText.textContent = text;
        };
        try {
            await execute({ current, progress, snapshot: view.value });
        } catch (error) {
            if (activeCurrent !== current) return;
            if (!current.signal.aborted) {
                output.textContent = error instanceof Error ? error.message : String(error);
                reportError(error);
            }
        } finally {
            // A superseded run must never unlock another run's controls.
            if (activeCurrent === current) {
                if (current.signal.aborted) output.textContent = canceled;
                activeCurrent = undefined;
                setBusy(false);
            }
        }
    }

    async function preview({ snapshot, current, progress }: Run) {
        const { date, time, hours, days, metric } = snapshot;
        workspace.syncRangeBounds();
        const result = await app.showAccrualPreview(`${date}T${time}`, hours, days, metric, {
            signal: current.signal,
            onProgress: (c, t) => progress(`GPU shadow: ${c}/${t} samples…`),
            onPhase: progress,
        });
        if (!current()) return;
        status.textContent = result ?? STALE;
        return result !== undefined;
    }

    async function compare({ snapshot, current, progress }: Run) {
        const { date, time, hours, days, metric } = snapshot;
        const diff = await app.compareScenario(`${date}T${time}`, hours, days, metric, {
            signal: current.signal,
            onProgress: (stage, c, t) => progress(`Scenario (${stage}): ${c}/${t} samples…`),
            onPhase: progress,
        });
        if (!current()) return;
        if (!diff) {
            scenarioStatus.textContent = STALE;
            return;
        }
        scenario.renderScenarioDiff(diff);
        return true;
    }

    async function attribute({ snapshot, current, progress }: Run) {
        const { date, time, hours, days, rule } = snapshot;
        const res = await app.computeRoiAttribution(`${date}T${time}`, hours, days, rule, {
            signal: current.signal,
            onProgress: (c, t) => progress(`Contributors: ${c}/${t} sun directions…`),
            onPhase: progress,
        });
        if (!current()) return;
        if (!res) {
            status.textContent = STALE;
            return;
        }
        area.renderAttribution(res);
        displayPopover.hidden = true;
        status.textContent = `${res.contributions.length} buildings contribute to ${formatArea(res.unionShadowedAreaM2)} union shadow.`;

        return true;
    }

    const replace = { history: 'replace', source: 'run' } as const;
    compute.addEventListener('click', () =>
        run('Computing citywide GPU shadows…', status, 'Calculation canceled.', async (task) => {
            if (!startDate.value || !startTime.value) throw new Error('Choose a local start date and time.');
            if ((await preview(task)) && task.current()) view.update({ attr: false, impact: false }, replace);
        }),
    );
    compareScenario.addEventListener('click', () =>
        run('Comparing proposed vs baseline…', scenarioStatus, 'Comparison canceled.', async (task) => {
            if ((await compare(task)) && task.current()) view.set('impact', true, replace);
        }),
    );
    runAttribution.addEventListener('click', () =>
        run('Analyzing shadow contributors…', status, 'Analysis canceled.', async (task) => {
            if ((await attribute(task)) && task.current()) view.set('attr', true, replace);
        }),
    );
    runMonthly.addEventListener('click', () =>
        run(
            'Computing 12-month profile…',
            monthlyStatus,
            'Monthly profile canceled.',
            async ({ snapshot, current, progress }) => {
                const year = Number(snapshot.date.slice(0, 4));
                const profile = await app.computeMonthlyProfile(year, snapshot.time, snapshot.hours, {
                    signal: current.signal,
                    onProgress: (m, total) => progress(`Monthly profile: month ${m}/${total}…`),
                });
                if (current() && !profile) monthlyStatus.textContent = STALE;
            },
        ),
    );

    return (apply: (snapshot: Snapshot) => void, onProgress?: (text: string) => void) =>
        run(
            'Restoring view…',
            status,
            'Restoration canceled.',
            async (task) => {
                const { snapshot, progress } = task;
                apply(snapshot);
                if (snapshot.impact && snapshot.edits.length) {
                    progress('Restoring scenario impact comparison…');
                    await compare(task);
                } else if ((await preview(task)) && task.current() && snapshot.attr && snapshot.roi) {
                    progress('Restoring shadow contributors…');
                    await attribute(task);
                }
            },
            onProgress,
        );
}
