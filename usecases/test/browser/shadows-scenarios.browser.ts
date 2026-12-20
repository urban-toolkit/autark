import { expect, it, vi } from 'vitest';
import { ShadowsApp } from '../../src/shadows/src/app';
import { computeScenarioDiffMetrics } from '../../src/shadows/src/scenario';
import { initUi } from '../../src/shadows/src/ui';

it('preserves a comparison when canceling a lot and clears it on a committed edit', async () => {
    const html = await fetch('/usecases/src/shadows/main.html').then(response => response.text());
    const page = new DOMParser().parseFromString(html, 'text/html');
    document.body.replaceChildren(...[...page.body.children].map(element => document.importNode(element, true)));
    const app = new ShadowsApp();
    const baseline = { type: 'FeatureCollection', features: [{ id: 'a', properties: { height: 10 } }] };
    const map = { setBuildingPicking: vi.fn(), setRoiTool: vi.fn(), updateBuildingsGeometry: vi.fn() };
    Object.assign(app, {
        map, baselineBuildings: baseline, buildings: baseline,
        data: { db: { getWorkspaceConfiguration: () => ({ crs: 'EPSG:3857' }) } },
    });
    app.compareScenario = async () => computeScenarioDiffMetrics([0], [61], {
        mask: new Uint8Array([1]), insideCount: 1, cellAreaM2: 10,
    }, 'gross', 120).metrics;
    initUi(app);
    const click = (id: string) => document.getElementById(id)!.click();
    click('modeScenario');
    app.addScenarioEdit({ kind: 'replace', sourceId: 'a', heightMeters: 25 });
    click('compareScenario');
    await new Promise(resolve => setTimeout(resolve, 0));
    const metrics = document.getElementById('scenarioMetrics')!;
    expect(metrics.hidden).toBe(false);
    const saved = location.hash;
    expect(new URLSearchParams(saved.slice(1)).has('impact')).toBe(true);
    click('addVacantLot');
    click('addVacantLot');
    expect(metrics.hidden).toBe(false);
    await Promise.resolve();
    expect(location.hash).toBe(saved);
    expect(map.updateBuildingsGeometry).toHaveBeenCalledTimes(1);
    app.addScenarioEdit({ kind: 'replace', sourceId: 'a', heightMeters: 45 });
    expect(metrics.hidden).toBe(true);
    expect(metrics.textContent).toBe('');
    await Promise.resolve();
    expect(new URLSearchParams(location.hash.slice(1)).has('impact')).toBe(false);
    click('resetScenario');
    expect(map.updateBuildingsGeometry).toHaveBeenLastCalledWith(baseline);
    expect(baseline.features[0].properties.height).toBe(10);
});
