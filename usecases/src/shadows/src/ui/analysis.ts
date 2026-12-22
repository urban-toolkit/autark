import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import { Latest, type Current } from '@urban-toolkit/autk-ui';
import type { ShadowsView } from './view';
import type { Workspace } from './workspace';
import type { bindArea } from './area';
import type { bindMonthly } from './monthly';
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
    monthly: ReturnType<typeof bindMonthly>,
) {
    const {
        computeBanner,
        computeBannerText,
        cancel,
        compute,
        status,
        runAttribution,
        compareScenario,
        scenarioStatus,
        monthlyStatus,
    } = controls;
    /** The running computation, which Cancel aborts. Only one runs at a time: setBusy disables every run button. */
    const activeRun = new Latest();
    let activeCurrent: Current | undefined;
    const STALE = 'The study changed. Run again to update the results.';
    const off = view.onChange((next, prev, options) => {
        const timeChanged = next.date !== prev.date || next.days !== prev.days ||
            next.time !== prev.time || next.hours !== prev.hours;
        if (next.time !== prev.time || next.hours !== prev.hours || next.date.slice(0, 4) !== prev.date.slice(0, 4)) {
            app.clearMonthlyProfile();
            monthly.clear();
        }
        if (next.roi !== prev.roi || (!next.attr && prev.attr)) area.clearAttribution();
        if (options.source === 'url') return;
        if (timeChanged || next.metric !== prev.metric || next.edits !== prev.edits) {
            if (activeCurrent) activeRun.cancel();
            area.clearAttribution();
            workspace.clearImpact();
            status.textContent = '';
        }
    });
    const setBusy = (busy: boolean, text = 'Computing GPU shadows…') => {
        controls.setBusy(busy);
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
        execute?: (run: Run) => Promise<void>,
        onProgress?: (text: string) => void,
        preloadMonthly = false,
    ) {
        const current = activeRun.start();
        activeCurrent = current;
        if (onProgress) controls.setBusy(true);
        else setBusy(true, title);
        workspace.clearError();
        const progress = (text: string) => {
            if (!current()) return;
            if (onProgress) onProgress(text);
            else computeBannerText.textContent = text;
        };
        try {
            const task = { current, progress, snapshot: view.value };
            await execute?.(task);
            // A tab opened during another calculation shares its cancellation and progress gate.
            if (current() && !monthly.ready() && (preloadMonthly || view.value.monthly)) {
                output = monthlyStatus;
                canceled = 'Monthly profile canceled.';
                await profile(task);
            }
        } catch (error) {
            if (activeCurrent !== current) return;
            if (!current.signal.aborted) {
                output.textContent = error instanceof Error ? error.message : String(error);
                workspace.reportError(error);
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
        const result = await app.showAccrualPreview(`${date}T${time}`, hours, days, metric, {
            signal: current.signal,
            onProgress: (c, t) => progress(`GPU shadow: ${c}/${t} samples…`),
            onPhase: progress,
        });
        if (!current()) return;
        if (result !== undefined) workspace.clearImpact();
        status.textContent = result === undefined ? STALE : '';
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
        scenario.renderScenarioDiff(diff, !!snapshot.roi);
        return true;
    }

    async function attribute({ snapshot, current, progress }: Run, rule = snapshot.rule) {
        const { date, time, hours, days } = snapshot;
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
        workspace.clearImpact();
        area.renderAttribution(res);
        status.textContent = '';

        return true;
    }

    const replace = { history: 'replace', source: 'run' } as const;
    function submit(event: Event) {
        event.preventDefault();
        if (compute.disabled) return;
        void run('Computing citywide GPU shadows…', status, 'Calculation canceled.', async (task) => {
            if ((await preview(task)) && task.current()) view.update({ attr: false, impact: false }, replace);
        });
    }
    compute.form!.addEventListener('submit', submit);
    compareScenario.addEventListener('click', () =>
        run('Comparing proposed vs baseline…', scenarioStatus, 'Comparison canceled.', async (task) => {
            if ((await compare(task)) && task.current()) view.set('impact', true, replace);
        }),
    );
    runAttribution.addEventListener('click', () =>
        run('Analyzing shadow contributors…', status, 'Analysis canceled.', async (task) => {
            if ((await attribute(task)) && task.current()) view.update({ attr: true, impact: false }, replace);
        }),
    );
    async function profile({ snapshot, current, progress }: Run) {
        monthlyStatus.textContent = '';
        const year = Number(snapshot.date.slice(0, 4));
        const result = await app.computeMonthlyProfile(year, snapshot.time, snapshot.hours, {
            signal: current.signal,
            onProgress: (m, total) => progress(`Monthly profile: month ${m}/${total}…`),
        });
        if (current() && !result) monthlyStatus.textContent = STALE;
    }

    function loadMonthly() {
        if (!activeCurrent && !monthly.ready()) {
            void run('Computing monthly profile…', monthlyStatus, 'Monthly profile canceled.');
        }
    }

    const restore = (apply: (snapshot: Snapshot) => void, onProgress?: (text: string) => void) =>
        run(
            'Restoring view…',
            status,
            'Restoration canceled.',
            async (task) => {
                const { snapshot, progress } = task;
                apply(snapshot);
                const enterImpact = snapshot.mode === 'scenario';
                const proposal = enterImpact && snapshot.edits.length > 0;
                const comparison = proposal && snapshot.impact;
                // A link can request a restored analysis, but only a completed overlap unlocks Impact.
                if (enterImpact) view.set('mode', 'area', replace);
                if (!(await preview(task)) || !task.current() || !snapshot.roi) return;
                if (!snapshot.attr && !proposal) return;
                progress('Restoring shadow contributors…');
                const rule = proposal ? 'overlap' : snapshot.rule;
                if (!(await attribute(task, rule)) || !task.current()) return;
                if (enterImpact && rule === 'overlap' && view.value.mode === 'area') {
                    view.update({ mode: 'scenario', rule, attr: true }, replace);
                    if (comparison) {
                        progress('Restoring scenario impact comparison…');
                        await compare(task);
                    }
                }
            },
            onProgress, true,
        );
    return { restore, loadMonthly, dispose() { off(); compute.form!.removeEventListener('submit', submit); activeRun.cancel(); } };
}
