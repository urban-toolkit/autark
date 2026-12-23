import { expect, it, vi } from 'vitest';
import { ShadowsApp } from '../../../../src/shadows/src/app';
import { initUi } from '../../../../src/shadows/src/ui';

async function setup() {
    const html = await fetch('/usecases/src/shadows/main.html').then((response) => response.text());
    const page = new DOMParser().parseFromString(html, 'text/html');
    document.body.replaceChildren(...[...page.body.children].map((element) => document.importNode(element, true)));
    const app = new ShadowsApp();
    Object.assign(app, {
        baselineBuildings: { type: 'FeatureCollection', features: [] },
        map: {
            setBuildingPicking() {},
            setRoiTool() {},
            showRoiPolygon() {},
            showClearedSite() {},
            clearBuildingAttribution() {},
            showBuildingAttribution() {},
            updateBuildingsGeometry() {},
            highlightBuildingSources() {},
        },
    });
    return app;
}

it('uses the restored period for Run and ignores a canceled result', async () => {
    const app = await setup();
    const previous = location.href;
    history.replaceState(null, '', '#date=2024-12-21&days=3&time=09%3A00&hours=2&metric=continuous');
    try {
        const requests: unknown[][] = [];
        let lastSignal: AbortSignal | undefined;
        let complete!: (text: string) => void;
        app.showAccrualPreview = async (start, hours, days, metric, options) => {
            requests.push([start, hours, days, metric]);
            lastSignal = options?.signal;
            if (requests.length === 1) return 'Restored.';
            return new Promise<string>((resolve) => {
                complete = resolve;
            });
        };

        const profile = vi.spyOn(app, 'computeMonthlyProfile').mockImplementation(async (_year, _time, _hours, opts) => {
            opts?.onProgress?.(12, 12);
            return { samples: [], totalScore: 0 };
        });
        const ui = initUi(app);
        const progress = vi.fn();
        await ui.runInitialShadow(progress);
        expect(profile).toHaveBeenCalledExactlyOnceWith(2024, '09:00', 2, expect.any(Object));
        expect(progress).toHaveBeenCalledWith('Monthly profile: month 12/12…');
        const run = document.querySelector<HTMLButtonElement>('#computeInstant')!;
        const cancel = document.querySelector<HTMLButtonElement>('#cancelShadow')!;
        const status = document.getElementById('instantStatus')!;
        expect(status.textContent).toBe('');
        run.click();
        expect(requests).toEqual([
            ['2024-12-21T09:00', 2, 3, 'continuous'],
            ['2024-12-21T09:00', 2, 3, 'continuous'],
        ]);
        expect(run.disabled).toBe(true);
        cancel.click();
        expect(lastSignal?.aborted).toBe(true);
        complete('Obsolete result');
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(status.textContent).toBe('Calculation canceled.');
        expect(run.disabled).toBe(false);
        for (const id of ['runMonthly', 'runAttribution', 'compareScenario']) {
            expect(document.getElementById(id)!.matches(':disabled')).toBe(true);
        }
        ui.dispose();
    } finally {
        history.replaceState(null, '', previous);
    }
});

it.each([
    { flags: '', unlocked: false },
    { flags: '&attr=1&rule=nearest', unlocked: false },
    { flags: '&attr=1', unlocked: true },
])('restores Impact only after computing Overlap for a saved area ($flags)', async ({ flags, unlocked }) => {
    const app = await setup();
    const previous = location.href;
    history.replaceState(null, '', '#mode=scenario&roi=-74,40.7,-74,40.71,-73.99,40.71,-74,40.7' + flags);
    app.showAccrualPreview = async () => 'Restored.';
    app.computeMonthlyProfile = async () => ({ samples: [], totalScore: 0 });
    const impact = document.querySelector<HTMLButtonElement>('#modeScenario')!;
    const attribute = vi.spyOn(app, 'computeRoiAttribution').mockImplementation(async (_start, _hours, _days, rule = 'overlap') => {
        expect(impact.disabled).toBe(true);
        return {
            rule, unionShadowedAreaM2: 0, sumAttributedAreaM2: 0, contributions: [],
            windowMinutes: 240, validMinutes: 240, receiverCount: 1,
        };
    });
    const ui = initUi(app);
    try {
        await ui.runInitialShadow();
        expect(attribute).toHaveBeenCalledTimes(flags ? 1 : 0);
        expect(document.getElementById('analysisError')!.hidden).toBe(true);
        expect(impact.disabled).toBe(!unlocked);
        expect(impact.getAttribute('aria-pressed')).toBe(String(unlocked));
        expect(new URLSearchParams(location.hash.slice(1)).get('mode')).toBe(unlocked ? 'scenario' : 'area');
        if (unlocked) {
            document.getElementById('modeExplore')!.click();
            document.querySelector<HTMLButtonElement>('[data-metric="continuous"]')!.click();
            expect(impact.disabled).toBe(true);
        }
    } finally {
        ui.dispose();
        history.replaceState(null, '', previous);
    }
});
