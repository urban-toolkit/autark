import { afterEach, expect, it } from 'vitest';
import { initUi } from '../../src/urbane/src/ui';
import { defaultBlocks } from '../../src/urbane/src/compute-impact';
import type { UrbaneApp } from '../../src/urbane/src/app';

let stylesheet: HTMLLinkElement;
afterEach(() => { stylesheet?.remove(); document.body.replaceChildren(); });

it('separates site editing, impact controls, and results in the scrollable inspector', async () => {
    const html = await (await fetch('/usecases/src/urbane/main.html')).text();
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    document.querySelector<HTMLElement>('#loading-overlay')!.hidden = true;
    stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/usecases/src/urbane/main.css';
    await new Promise<void>(resolve => { stylesheet.onload = () => resolve(); document.head.append(stylesheet); });
    const changes = Array.from({ length: 20 }, (_, i) => ({ id: String(i), existing: 50, proposed: 25 + i / 10, delta: -25 + i / 10 }));
    const scenario = {
        analysis: 'sky', use: 'mixedUse', blocks: defaultBlocks(80), siteId: 'site',
        site: { properties: { name: 'Development site' } }, context: { features: [] },
        roads: { features: changes.map(row => ({ properties: { urbaneRoadId: row.id, name: 'Church Street' } })) },
        skyChanges: changes, changes: [], skyComputed: true, computed: false, running: false, view: 'difference',
    };
    const app = {
        datasets: [], weights: [], skyExposureWeight: 0, invertedFields: new Set(), uploadedIndicators: [],
        activeDimensions: ['compute.score', 'sjoin.avg.skyExposure'], thematicColumn: 'compute.score',
        currentLevel: 'neighborhoods', selectedNeighIds: [] as number[], selectedBuildingIds: [0], neighborhoodNames: [],
        scenario: undefined as typeof scenario | undefined, onChange: () => {}, setBasemap: () => {},
        openProposal() { this.scenario = scenario; this.onChange(); },
    };
    initUi(app as unknown as UrbaneApp);
    const guide = document.querySelector<HTMLElement>('#mapGuideText')!;
    expect(document.querySelector('.workflow-steps [aria-current] .step-number')!.textContent).toBe('1');
    expect(guide.textContent).toContain('Explore the map and charts');
    app.selectedNeighIds.push(0);
    app.onChange();
    expect(guide.textContent).toContain('select a neighborhood');
    app.currentLevel = 'active_buildings';
    app.selectedBuildingIds = [];
    app.onChange();
    expect(document.querySelector('.workflow-steps [aria-current] .step-number')!.textContent).toBe('2');
    expect(guide.textContent).toContain('Compare buildings across the views');
    app.selectedBuildingIds = [0, 1];
    app.onChange();
    expect(guide.textContent).toContain('select a development site');
    app.selectedBuildingIds = [0];
    app.onChange();
    expect(guide.textContent).toContain('select a development site');
    document.querySelector<HTMLButtonElement>('#proposalBtn')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    const content = document.querySelector<HTMLElement>('#impactContent')!;
    expect(content.hidden).toBe(false);
    expect(document.querySelector('.workflow-steps [aria-current] .step-number')!.textContent).toBe('3');
    expect(guide.textContent).toContain('Define the building design and compute its impact');
    expect(guide.textContent!.length).toBeLessThanOrEqual(90);
    expect(getComputedStyle(document.querySelector('#mapGuide')!).position).toBe('fixed');
    expect(getComputedStyle(document.querySelector('#mapGuide')!).pointerEvents).toBe('none');
    const nav = document.querySelector<HTMLElement>('.workflow-steps')!;
    expect(nav.closest('.mode-bar')).not.toBeNull();
    expect(document.querySelector('.masthead nav')).toBeNull();
    expect(getComputedStyle(nav).pointerEvents).toBe('auto');
    const active = document.querySelector<HTMLButtonElement>('#proposalBtn')!;
    const activeBounds = active.getBoundingClientRect();
    expect(document.elementFromPoint(activeBounds.left + activeBounds.width / 2, activeBounds.top + activeBounds.height / 2)?.closest('button')).toBe(active);
    const steps = [...document.querySelectorAll<HTMLElement>('.workflow-steps button')];
    expect(steps.map(step => step.querySelector('.step-number')!.textContent)).toEqual(['1', '2', '3']);
    expect(steps.map(step => step.dataset.stepState)).toEqual(['complete', 'complete', 'current']);
    expect(steps[2].getAttribute('aria-current')).toBe('step');
    const sections = [...content.querySelectorAll<HTMLElement>(':scope > .drawer-section')];
    expect(sections.map(section => section.id)).toEqual(['designPanel', 'impactPanel', 'resultPanel']);
    expect(sections[0].querySelector('#proposalForm')).not.toBeNull();
    expect(sections[1].querySelector('#computeImpact')).not.toBeNull();
    expect(sections[2].querySelector('#impactMetrics')).not.toBeNull();
    const results = document.querySelector<HTMLElement>('#impactResults')!;
    expect(results.closest('.drawer-section')).toBe(sections[2]);
    expect(results.querySelectorAll('li')).toHaveLength(20);
    expect(content.scrollHeight).toBeGreaterThan(content.clientHeight);
    expect(getComputedStyle(content).overflowY).toBe('auto');
    const inspector = document.querySelector<HTMLElement>('#inspectorDrawer')!;
    inspector.style.width = '320px';
    expect(sections.every(section => section.scrollWidth <= section.clientWidth + 1)).toBe(true);

    Object.assign(scenario, { demolished: true });
    app.onChange();
    expect(document.querySelector<HTMLElement>('#selectedSiteCard')!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>('#newBuildingCard')!.hidden).toBe(false);
    const add = document.querySelector<HTMLButtonElement>('#addBlock')!;
    for (let i = 0; i < 6; i++) add.click();
    expect(add.disabled).toBe(true);
    expect(document.querySelectorAll('#proposalBlocks fieldset')).toHaveLength(6);
});
