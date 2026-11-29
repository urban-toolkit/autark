import { afterEach, expect, it } from 'vitest';
import { initUi } from '../../usecases/src/urbane/ui';
import { defaultBlocks } from '../../usecases/src/urbane/impact';
import type { UrbaneApp } from '../../usecases/src/urbane/app';

let stylesheet: HTMLLinkElement;
afterEach(() => { stylesheet?.remove(); document.body.replaceChildren(); });

it('separates building parameters, impact controls, and full-height scrollable results into cards', async () => {
    const html = await (await fetch('/usecases/src/urbane/main.html')).text();
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    document.querySelector<HTMLElement>('#loading-overlay')!.hidden = true;
    stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/usecases/src/urbane/main.css';
    await new Promise<void>(resolve => { stylesheet.onload = () => resolve(); document.head.append(stylesheet); });
    const changes = Array.from({ length: 20 }, (_, i) => ({ id: String(i), existing: 50, proposed: 25 + i / 10, delta: -25 + i / 10 }));
    const scenario = {
        analysis: 'sky', use: 'mixedUse', blocks: defaultBlocks('mixedUse'), siteId: 'site',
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
    expect(getComputedStyle(document.querySelector('#mapGuide')!).position).toBe('absolute');
    expect(getComputedStyle(document.querySelector('#mapGuide')!).pointerEvents).toBe('none');
    const nav = document.querySelector<HTMLElement>('.workflow-steps')!;
    expect(nav.closest('#mapGuide')).not.toBeNull();
    expect(document.querySelector('.masthead nav')).toBeNull();
    expect(getComputedStyle(nav).pointerEvents).toBe('auto');
    const active = document.querySelector<HTMLButtonElement>('#proposalBtn')!;
    const activeBounds = active.getBoundingClientRect();
    expect(document.elementFromPoint(activeBounds.left + activeBounds.width / 2, activeBounds.top + activeBounds.height / 2)?.closest('button')).toBe(active);
    const steps = [...document.querySelectorAll<HTMLElement>('.workflow-steps button')];
    expect(steps.map(step => step.querySelector('.step-number')!.textContent)).toEqual(['1', '2', '3']);
    const arrows = [...document.querySelectorAll('.workflow-steps .step-arrow')];
    expect(arrows).toHaveLength(2);
    expect(arrows.every(arrow => arrow.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(steps.map(step => step.dataset.stepState)).toEqual(['complete', 'complete', 'current']);
    expect(steps[2].getAttribute('aria-current')).toBe('step');
    const cards = [...content.querySelectorAll<HTMLElement>(':scope > .scenario-card')];
    expect(cards.map(card => card.querySelector('h2')!.textContent)).toEqual(['Building parameters', 'Impact analysis', 'Results']);
    expect(cards[0].querySelector('#proposalForm')).not.toBeNull();
    expect(cards[1].querySelector('#computeImpact')).not.toBeNull();
    expect(cards[1].querySelector('#impactResults')).toBeNull();
    expect(cards[2].querySelector('#impactMetrics')).not.toBeNull();
    const results = document.querySelector<HTMLElement>('#impactResults')!;
    expect(results.closest('.scenario-card')).toBe(cards[2]);
    expect(results.querySelectorAll('li')).toHaveLength(20);
    expect(results.scrollHeight).toBeGreaterThan(results.clientHeight);
    expect(getComputedStyle(results).overflowY).toBe('auto');
    const before = cards[0].getBoundingClientRect();
    const impact = cards[1].getBoundingClientRect();
    const last = cards[2].getBoundingClientRect();
    expect(impact.top - before.bottom).toBeGreaterThanOrEqual(12);
    expect(last.top - impact.bottom).toBeGreaterThanOrEqual(12);
    expect(last.height).toBeGreaterThanOrEqual(220);
    expect(last.bottom).toBeLessThanOrEqual(content.getBoundingClientRect().bottom + 1);
    const input = cards[0].querySelector('input')!;
    expect(input.getBoundingClientRect().height).toBeGreaterThanOrEqual(30);
    const controls = ['thematicSelect', 'proposalUse', 'impactAnalysis', 'csvLabel', 'csvAggregation', 'computeImpact', 'csvApply']
        .map(id => document.getElementById(id)!);
    controls.push(input);
    expect(new Set(controls.map(control => getComputedStyle(control).fontFamily)).size).toBe(1);
    expect(new Set(controls.map(control => getComputedStyle(control).fontSize)).size).toBe(1);
    expect(new Set(controls.map(control => getComputedStyle(control).minHeight)).size).toBe(1);
    expect(new Set(controls.map(control => getComputedStyle(control).borderRadius)).size).toBe(1);
    expect(getComputedStyle(cards[0]).borderRadius).toBe(getComputedStyle(document.querySelector('#dataPanel')!).borderRadius);
    results.scrollTop = 100;
    expect(cards[0].getBoundingClientRect().top).toBe(before.top);
    const inspector = document.querySelector<HTMLElement>('.inspector')!;
    inspector.style.width = '320px';
    expect(cards.every(card => card.scrollWidth <= card.clientWidth + 1)).toBe(true);
    expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth + 1);
    const add = document.querySelector<HTMLButtonElement>('#addBlock')!;
    for (let i = 0; i < 4; i++) add.click();
    expect(add.disabled).toBe(true);
    const blocks = document.querySelector<HTMLElement>('#proposalBlocks')!;
    expect(blocks.querySelectorAll('fieldset')).toHaveLength(6);
    expect(blocks.scrollHeight).toBeGreaterThan(blocks.clientHeight);
    const apply = document.querySelector<HTMLElement>('#proposalForm .primary')!;
    expect(apply.getBoundingClientRect().bottom).toBeLessThanOrEqual(cards[0].getBoundingClientRect().bottom);
});
