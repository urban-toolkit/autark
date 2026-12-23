import { expect, it, vi } from 'vitest';
import { ShadowsApp } from '../../../../src/shadows/src/app';
import { computeScenarioDiffMetrics } from '../../../../src/shadows/src/scenario';
import { initUi } from '../../../../src/shadows/src/ui';

it('edits buildings in place, compares explicitly and undoes each site independently', async () => {
    const html = await fetch('/usecases/src/shadows/main.html').then(response => response.text());
    const page = new DOMParser().parseFromString(html, 'text/html');
    document.body.replaceChildren(...[...page.body.children].map(element => document.importNode(element, true)));
    const app = new ShadowsApp();
    const geometry = { type: 'Polygon', coordinates: [[[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]]] };
    const baseline = { type: 'FeatureCollection', features: [
        { id: 'a', geometry, properties: { height: 10 } },
        { id: '<img src=x onerror=alert(1)>', geometry, properties: { height: 23 } },
    ] };
    const map = { showClearedSite: vi.fn(), highlightBuildingSources: vi.fn(), clearBuildingAttribution: vi.fn(), showBuildingAttribution: vi.fn(), showRoiPolygon: vi.fn(), setBuildingPicking: vi.fn(), setRoiTool: vi.fn(), updateBuildingsGeometry: vi.fn() };
    Object.assign(app, {
        map, baselineBuildings: baseline, buildings: baseline,
        data: { db: { getWorkspaceConfiguration: () => ({ crs: 'EPSG:3857' }) } },
    });
    app.compareScenario = async () => computeScenarioDiffMetrics([0], [61], {
        mask: new Uint8Array([1]), insideCount: 1, cellAreaM2: 10,
    }, 'gross', 120).metrics;
    const compare = vi.spyOn(app, 'compareScenario');
    const ui = initUi(app);
    const click = (id: string) => document.getElementById(id)!.click();
    click('modeArea');
    app.setRoiPolygon([[-74, 40.7], [-74, 40.71], [-73.99, 40.71]]);
    app.computeRoiAttribution = async () => ({
        rule: 'overlap', unionShadowedAreaM2: 10, sumAttributedAreaM2: 10,
        contributions: [{ sourceId: 'a', weightedAreaM2: 10, meanMinutes: 60, shareOfUnion: 1 }],
        windowMinutes: 240, validMinutes: 240, receiverCount: 1,
    });
    click('runAttribution');
    await new Promise(resolve => setTimeout(resolve, 0));
    click('modeScenario');
    expect(document.getElementById('scenarioView')!.hidden).toBe(false);
    expect(map.showRoiPolygon).toHaveBeenCalledTimes(1);
    expect(map.showBuildingAttribution).toHaveBeenCalledWith(baseline, new Map([['a', 10]]), 10);
    app.selectBuilding('a');
    expect(document.getElementById('buildingEditor')!.hidden).toBe(false);
    click('demolishSelected');
    expect(map.showClearedSite).toHaveBeenLastCalledWith([expect.any(Array)]);
    expect(document.getElementById('newBuildingCard')!.hidden).toBe(false);
    const total = document.querySelector<HTMLOutputElement>('#designTotalHeight')!;
    const blocks = document.getElementById('scenarioBlocks')!;
    const setHeight = (input: HTMLInputElement, value: string) => {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const block = (index: number) => blocks.querySelectorAll('fieldset')[index];
    const height = (index: number) => block(index).querySelector<HTMLInputElement>('[name=height]')!;
    const remove = (index: number) => block(index).querySelector<HTMLButtonElement>('.block-remove-btn')!;
    expect(height(0).getBoundingClientRect().height).toBeGreaterThan(0);
    expect(remove(0).disabled).toBe(true);
    expect(total.value).toBe('Total height · 80 m');
    setHeight(height(0), '100');
    click('addScenarioBlock');
    for (const index of [0, 1]) {
        expect([...block(index).querySelectorAll('input')].map(input => input.name)).toEqual(['height', 'width', 'depth']);
        expect(remove(index).disabled).toBe(false);
    }
    expect(total.value).toBe('Total height · 175 m');
    setHeight(height(1), '20');
    setHeight(height(0), '90');
    expect(blocks.closest('details')).toBeNull();
    expect(total.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(total.value).toBe('Total height · 110 m');
    const draw = vi.spyOn(app, 'startVacantLotDraw');
    click('addVacantLot');
    expect(draw).toHaveBeenCalledWith([
        { height: 90, width: 100, depth: 100 }, { height: 20, width: 85, depth: 85 },
    ]);
    click('cancelTool');
    remove(0).click();
    expect(height(0).value).toBe('20');
    expect(remove(0).disabled).toBe(true);
    expect(total.value).toBe('Total height · 20 m');
    expect(map.showBuildingAttribution).toHaveBeenCalledTimes(2);
    expect(compare).not.toHaveBeenCalled();
    click('compareScenario');
    await new Promise(resolve => setTimeout(resolve, 0));
    const metrics = document.getElementById('scenarioMetrics')!;
    expect(metrics.hidden).toBe(false);
    const saved = location.hash;
    expect(new URLSearchParams(saved.slice(1)).has('impact')).toBe(true);
    expect(compare).toHaveBeenCalledOnce();
    click('addVacantLot');
    expect(map.setBuildingPicking).toHaveBeenLastCalledWith(false);
    click('cancelTool');
    expect(map.setBuildingPicking).toHaveBeenLastCalledWith(true);
    expect((document.getElementById('compareScenario') as HTMLButtonElement).disabled).toBe(true);
    expect(metrics.hidden).toBe(false);
    await Promise.resolve();
    expect(location.hash).toBe(saved);
    expect(map.updateBuildingsGeometry).toHaveBeenCalledTimes(1);
    click('closeBuilding');
    expect(document.getElementById('buildingEditor')!.hidden).toBe(true);
    document.querySelector<HTMLElement>('#scenarioEditsList .autk-row-action')!.click();
    expect(document.getElementById('newBuildingCard')!.hidden).toBe(false);
    expect(height(0).getBoundingClientRect().height).toBeGreaterThan(0);
    app.addScenarioEdit({
        kind: 'redevelop', sourceId: 'a', heightMeters: 45,
        footprint: [[0, 0], [0, 0.0005], [0.0005, 0.0005], [0, 0]],
    });
    expect(compare).toHaveBeenCalledOnce();
    expect(map.highlightBuildingSources).toHaveBeenLastCalledWith(expect.anything(), new Set(['a']));
    const list = document.getElementById('scenarioEditsList')!;
    expect(list.children).toHaveLength(1);
    expect(list.textContent).toContain('Rebuilt');
    expect(list.textContent).not.toContain('Demolished');
    const other = baseline.features[1].id;
    app.addScenarioEdit({ kind: 'replace', sourceId: other, heightMeters: 55 });
    app.addScenarioEdit({ kind: 'replace', sourceId: other, heightMeters: 70 });
    expect(list.children).toHaveLength(2);
    expect(list.textContent).toContain(other);
    expect(list.querySelector('img')).toBeNull();
    list.querySelector<HTMLElement>('[aria-label^=Undo]')!.click();
    expect(list.children).toHaveLength(1);
    expect(list.textContent).toContain('70 m');
    expect(map.updateBuildingsGeometry.mock.lastCall![0].features[0]).toEqual(baseline.features[0]);
    expect(map.highlightBuildingSources).toHaveBeenLastCalledWith(expect.anything(), new Set([other]));
    expect(metrics.hidden).toBe(true);
    expect(metrics.textContent).toBe('');
    await Promise.resolve();
    expect(new URLSearchParams(location.hash.slice(1)).has('impact')).toBe(false);
    click('resetScenario');
    for (const id of ['resetScenario', 'compareScenario']) {
        const button = document.getElementById(id) as HTMLButtonElement;
        expect(button.hidden).toBe(false);
        expect(button.disabled).toBe(true);
    }
    expect(map.updateBuildingsGeometry).toHaveBeenLastCalledWith(baseline);
    expect(map.highlightBuildingSources).toHaveBeenLastCalledWith(baseline, new Set());
    expect(map.showBuildingAttribution).toHaveBeenLastCalledWith(baseline, new Map([['a', 10]]), 10);
    expect(baseline.features[0].properties.height).toBe(10);
    click('modeExplore');
    click('modeArea');
    expect(map.showRoiPolygon).toHaveBeenCalledTimes(1);
    click('clearRoi');
    expect(map.showRoiPolygon).toHaveBeenLastCalledWith(null);
    ui.dispose();
});
