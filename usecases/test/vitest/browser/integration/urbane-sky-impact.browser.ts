import { afterEach, expect, it } from 'vitest';
import { initUi } from '../../../../src/urbane/src/ui';
import type { UrbaneApp } from '../../../../src/urbane/src/app';

afterEach(() => document.body.replaceChildren());

it('lets road sky exposure run without a landmark and shows segment changes and matching legends', async () => {
    const html = await (await fetch('/usecases/src/urbane/main.html')).text();
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const scenario = {
        analysis: 'view', use: 'office', blocks: [{ stories: 3, floorHeight: 3 }], siteId: 'site',
        site: { properties: { name: 'Development site' } }, context: { features: [] },
        roads: { features: [{ properties: { urbaneRoadId: '0', name: 'Broadway' } }] },
        skyChanges: [] as { id: string; existing: number; proposed: number; delta: number }[],
        changes: [] as { id: string; existing: number; proposed: number; delta: number }[], skyComputed: false, computed: false, running: false, view: 'proposed', targetId: undefined as string | undefined,
    };
    let runs = 0;
    let selected = '';
    const app = {
        datasets: [], weights: [], skyExposureWeight: 0, invertedFields: new Set(), uploadedIndicators: [],
        activeDimensions: ['compute.score', 'sjoin.avg.skyExposure'], thematicColumn: 'compute.score',
        currentLevel: 'active_buildings', selectedNeighIds: [], selectedBuildingIds: [0], neighborhoodNames: [],
        scenario, onChange: () => {}, setBasemap: () => {},
        setImpactAnalysis(analysis: string) { scenario.analysis = analysis; this.onChange(); },
        setImpactView(view: string) { scenario.view = view; this.onChange(); },
        highlightImpactResult(id: string) { selected = id; },
        async runImpact() {
            runs++;
            scenario.skyChanges = [{ id: '0', existing: 50, proposed: 25, delta: -25 },
                ...Array.from({ length: 24 }, (_, i) => ({ id: String(i + 1), existing: 50, proposed: 51 + i, delta: 1 + i })),
                { id: '25', existing: 50, proposed: 49.9, delta: -0.1 },
                ...[-1, 0.5, -0.5, 1.1, -1.1].map((delta, i) => ({ id: String(i + 26), existing: 50, proposed: 50 + delta, delta }))];
            scenario.roads.features = scenario.skyChanges.map(row => ({ properties: { urbaneRoadId: row.id, name: 'Broadway' } }));
            scenario.skyComputed = true;
            scenario.view = 'proposed';
            this.onChange();
        },
    };
    initUi(app as unknown as UrbaneApp);
    const views = [...document.querySelectorAll<HTMLButtonElement>('#impactViews button')];
    expect(views.map(button => button.textContent)).toEqual(['Existing', 'Proposed']);
    const [existing, proposed] = views;
    expect(proposed.disabled).toBe(false);
    expect(proposed.getAttribute('aria-pressed')).toBe('true');
    const compute = document.querySelector<HTMLButtonElement>('#computeImpact')!;
    expect(compute.disabled).toBe(true);
    const guide = document.querySelector('#mapGuideText')!;
    expect(guide.textContent).toContain('Define the building design');
    scenario.targetId = 'landmark';
    app.onChange();
    expect(guide.textContent).toContain('compute its impact');
    scenario.running = true;
    app.onChange();
    expect(guide.textContent).toContain('compute its impact');
    scenario.running = false;
    const analysis = document.querySelector<HTMLSelectElement>('#impactAnalysis')!;
    analysis.value = 'sky';
    analysis.dispatchEvent(new Event('change'));
    expect(compute.disabled).toBe(false);
    expect(analysis.selectedOptions[0].textContent).toBe('Sky exposure');
    expect(guide.textContent).toContain('compute its impact');
    expect(document.querySelector('#targetStatus')!.textContent).toContain('no target needed');
    expect(document.getElementById('resultPanel')!.hidden).toBe(true);
    existing.click();
    expect(existing.getAttribute('aria-pressed')).toBe('true');
    compute.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(runs).toBe(1);
    expect(document.getElementById('resultPanel')!.hidden).toBe(false);
    expect(document.querySelector('#impactResults')!.textContent).toContain('Broadway · segment 1');
    expect(document.querySelector('#impactResults')!.textContent).toContain('-25.0 percentage points');
    const metric = (label: string) => Array.from(document.querySelectorAll('#impactMetrics span'))
        .find(node => node.textContent === label)?.parentElement?.querySelector('strong')?.textContent;
    expect(metric('Loss')).toBe('2');
    expect(metric('No change')).toBe('5');
    expect(metric('Gain')).toBe('24');
    expect(document.querySelector<HTMLElement>('.legend .target')!.hidden).toBe(true);
    expect(document.querySelector('#impactLegendTitle')!.textContent).toBe('Sky exposure');
    expect(document.querySelector('#resultPanel p')).toBeNull();
    expect(document.querySelector('#impactResults ol')!.getAttribute('aria-label')).toBe('Impacted road segments');
    expect(proposed.getAttribute('aria-pressed')).toBe('true');
    existing.click();
    proposed.click();
    expect(proposed.getAttribute('aria-pressed')).toBe('true');
    expect(runs).toBe(1);
    expect(guide.textContent).toContain('Define the building design');
    document.querySelector<HTMLButtonElement>('#impactResults button')!.click();
    expect(selected).toBe('0');
    expect(document.querySelectorAll('#impactResults li')).toHaveLength(26);
    expect(document.querySelector('#impactResults')!.textContent).not.toContain('Broadway · segment 26');
    expect(document.querySelector('#impactResults')!.textContent).not.toContain('Broadway · segment 27');
    expect(document.querySelector('#impactResults')!.textContent).toContain('Broadway · segment 31');
    expect(document.querySelector('#impactResults')!.textContent).toContain('-1.1 percentage points');
    scenario.changes = [{ id: 'site', existing: 19.4, proposed: 9, delta: -10.4 },
        { id: 'neighbor', existing: 20, proposed: 30, delta: 10 }];
    scenario.computed = true;
    app.setImpactAnalysis('view');
    expect(document.querySelector('#impactLegendTitle')!.textContent).toBe('View impact');
    expect(document.querySelector('#resultPanel p')).toBeNull();
    expect(document.querySelector('#impactResults ol')!.getAttribute('aria-label')).toBe('Impacted buildings');
    expect(document.querySelectorAll('#impactResults li')).toHaveLength(1);
    const result = document.querySelector<HTMLButtonElement>('#impactResults button')!;
    expect(result.textContent).toContain('Building neighbor');
    expect(document.querySelector('#impactResults')!.textContent).not.toContain('Development site');
    expect(metric('Loss')).toBe('0');
    expect(metric('Analyzed')).toBe('1');
    result.click();
    expect(selected).toBe('neighbor');
    scenario.changes = scenario.changes.slice(0, 1);
    app.onChange();
    expect(document.querySelectorAll('#impactResults li')).toHaveLength(0);
    expect(metric('Analyzed')).toBe('0');
});
