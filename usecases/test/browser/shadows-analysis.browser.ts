import { expect, it } from 'vitest';
import { ShadowsApp } from '../../src/shadows/src/app';
import { initUi } from '../../src/shadows/src/ui';

it('uses the restored period for Run and ignores a canceled result', async () => {
    const html = await fetch('/usecases/src/shadows/main.html').then((response) => response.text());
    const page = new DOMParser().parseFromString(html, 'text/html');
    document.body.replaceChildren(...[...page.body.children].map((element) => document.importNode(element, true)));
    const previous = location.href;
    history.replaceState(null, '', '#date=2024-12-21&days=3&time=09%3A00&hours=2&metric=continuous');
    try {
        const app = new ShadowsApp();
        Object.assign(app, {
            baselineBuildings: { type: 'FeatureCollection', features: [] },
            map: {
                setBuildingPicking() {},
                setRoiTool() {},
                showRoiPolygon() {},
                updateBuildingsGeometry() {},
                highlightBuildingBySourceId() {},
            },
        });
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

        const ui = initUi(app);
        await ui.runInitialShadow();
        const run = document.querySelector<HTMLButtonElement>('#computeInstant')!;
        const cancel = document.querySelector<HTMLButtonElement>('#cancelShadow')!;
        const status = document.getElementById('instantStatus')!;
        expect(status.textContent).toBe('Restored.');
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
    } finally {
        history.replaceState(null, '', previous);
    }
});
