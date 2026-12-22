import { afterEach, expect, it } from 'vitest';
import { initUi } from '../../src/urbane/src/ui';
import { defaultBlocks } from '../../src/urbane/src/compute-impact';
import type { UrbaneApp } from '../../src/urbane/src/app';

let stylesheet: HTMLLinkElement;
afterEach(() => {
    stylesheet?.remove();
    document.body.style.removeProperty('width');
    document.body.style.removeProperty('height');
    document.body.replaceChildren();
});

it('keeps the inspector stable while scrolling the impact result list', async () => {
    const html = await (await fetch('/usecases/src/urbane/main.html')).text();
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    document.querySelector<HTMLElement>('#loading-overlay')!.hidden = true;
    stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = '/usecases/src/urbane/main.css';
    await new Promise<void>(resolve => { stylesheet.onload = () => resolve(); document.head.append(stylesheet); });
    const changes = Array.from({ length: 20 }, (_, i) => ({ id: String(i), existing: 50, proposed: 25 + i / 10, delta: -25 + i / 10 }));
    const scenario = {
        analysis: 'sky', blocks: defaultBlocks(), siteId: 'site', demolished: false, customFootprint: undefined as object | undefined,
        site: { properties: { name: 'Development site' } }, context: { features: [] },
        roads: { features: changes.map(row => ({ properties: { urbaneRoadId: row.id, name: 'Church Street' } })) },
        skyChanges: changes, changes: [], skyComputed: true, computed: false, running: false, view: 'proposed',
    };
    const app = {
        datasets: [], weights: [], skyExposureWeight: 0, invertedFields: new Set(), uploadedIndicators: [],
        activeDimensions: ['compute.score', 'sjoin.avg.skyExposure'], thematicColumn: 'compute.score',
        currentLevel: 'neighborhoods', selectedNeighIds: [] as number[], selectedBuildingIds: [0], neighborhoodNames: [],
        scenario: undefined as typeof scenario | undefined, onChange: () => {}, setBasemap: () => {},
        openProposal() { this.scenario = scenario; this.onChange(); },
        drawingFootprint: false,
        pending: null as ReturnType<typeof defaultBlocks> | null,
        demolishSite() {
            this.scenario = { ...this.scenario!, demolished: true, customFootprint: undefined };
            this.onChange();
        },
        setFootprintDrawing(blocks: ReturnType<typeof defaultBlocks> | null) {
            this.pending = blocks;
            this.drawingFootprint = !!blocks;
            this.onChange();
        },
        updateProposal(blocks: ReturnType<typeof defaultBlocks>, footprint = this.scenario?.customFootprint) {
            this.drawingFootprint = false;
            this.scenario = { ...this.scenario!, demolished: false, blocks, customFootprint: footprint };
            this.onChange();
        },
    };
    const workspace = document.querySelector<HTMLElement>('#app')!;
    const legend = document.createElement('div');
    legend.id = 'autkMapLegend-1';
    legend.style.cssText = 'width:250px;height:141px';
    document.getElementById('legendSlot')!.append(legend);
    const credits = document.createElement('span');
    credits.className = 'autk-map-attribution';
    credits.style.cssText = 'position:absolute;bottom:10px;left:10px;font:10px/12px sans-serif';
    credits.textContent = 'Made with Autark · © OpenStreetMap';
    workspace.append(credits);
    const dispose = initUi(app as unknown as UrbaneApp);
    expect(document.querySelector('#layerPanel, #layerSlot, .autk-layer-trigger')).toBeNull();
    const close = document.getElementById('closeInspectorBtn')!;
    const toggle = document.getElementById('toggleInspectorBtn')!;
    const drawer = document.getElementById('inspectorDrawer')!;
    const plotHost = document.getElementById('plotBodyTable');
    const checkExpansion = async () => {
        const expand = document.getElementById('expandCompare')!;
        const chart = document.getElementById('plotBodyParallel')!;
        const tabs = document.getElementById('dataPanel')!;
        const before = drawer.offsetHeight;
        const compact = chart.offsetHeight;
        expand.click();
        await new Promise(resolve => requestAnimationFrame(resolve));
        expect(drawer.offsetHeight).toBe(before);
        expect(chart.offsetHeight).toBeGreaterThan(compact);
        expect(chart.getBoundingClientRect().bottom).toBeLessThanOrEqual(tabs.getBoundingClientRect().top);
        expand.click();
        await new Promise(resolve => requestAnimationFrame(resolve));
        expect(drawer.offsetHeight).toBe(before);
        expect(chart.offsetHeight).toBe(compact);
    };
    document.getElementById('tableTab')!.click();
    await checkExpansion();
    document.getElementById('activeTab')!.click();
    await checkExpansion();
    close.focus();
    close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(drawer.inert).toBe(true);
    expect(legend.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(document.activeElement).toBe(toggle);
    toggle.click();
    expect(drawer.inert).toBe(false);
    expect(document.getElementById('activeTab')!.getAttribute('aria-selected')).toBe('true');
    expect(document.getElementById('plotBodyTable')).toBe(plotHost);
    const guide = document.querySelector<HTMLElement>('#mapGuideText')!;
    expect(document.getElementById('toggleGuide')).toBeNull();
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
    document.getElementById('csvTab')!.click();
    await checkExpansion();
    const bottom = drawer.querySelector<HTMLElement>('[data-edge="bottom"]')!;
    const resize = (key: string) => bottom.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    const natural = drawer.offsetHeight;
    resize('ArrowUp');
    expect(drawer.offsetHeight).toBeLessThan(natural);
    await checkExpansion();
    resize('Enter');
    expect(drawer.offsetHeight).toBe(natural);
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
    const guideBox = document.querySelector('#mapGuide')!.getBoundingClientRect();
    expect(guideBox.bottom).toBeLessThanOrEqual(drawer.getBoundingClientRect().top);
    const overview = document.getElementById('impactOverview')!;
    const results = document.getElementById('impactResults')!;
    const heading = document.getElementById('resultsTitle')!;
    function checkResultsScroll() {
        const before = heading.getBoundingClientRect();
        const computeTop = document.getElementById('computeImpact')!.getBoundingClientRect().top;
        expect(before.bottom).toBeLessThanOrEqual(results.getBoundingClientRect().top);
        expect(results.clientHeight).toBeGreaterThan(0);
        expect(content.scrollHeight).toBeLessThanOrEqual(content.clientHeight + 1);
        expect(getComputedStyle(results).overflowY).toBe('auto');
        expect(getComputedStyle(results).overscrollBehaviorY).toBe('contain');
        results.scrollTop = results.scrollHeight;
        expect(results.scrollTop).toBeGreaterThan(0);
        expect(heading.getBoundingClientRect().top).toBe(before.top);
        expect(document.getElementById('computeImpact')!.getBoundingClientRect().top).toBe(computeTop);
        expect(content.scrollTop).toBe(0);
        results.scrollTop = 0;
    }
    checkResultsScroll();
    expect(document.querySelector('#mapGuide')!.getBoundingClientRect().top).toBe(guideBox.top);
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
    const sections = [...overview.querySelectorAll<HTMLElement>('.drawer-section')];
    expect(sections.map(section => section.id)).toEqual(['designPanel', 'impactPanel', 'resultPanel']);
    expect(sections[0].querySelector('#selectedBuildingId')!.textContent).toBe('Building #site');
    expect(sections[1].querySelector('#computeImpact')).not.toBeNull();
    expect(sections[2].querySelector('#impactMetrics')).not.toBeNull();
    expect(heading.closest('.drawer-section')).toBe(sections[2]);
    expect(results.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(results.querySelectorAll('li')).toHaveLength(20);
    const last = results.querySelectorAll('button')[19];
    last.focus();
    const position = results.scrollTop;
    app.onChange();
    expect(document.activeElement).toBe(last);
    expect(results.scrollTop).toBe(position);
    results.scrollTop = 0;
    const inspector = document.querySelector<HTMLElement>('#inspectorDrawer')!;
    inspector.style.width = '320px';
    expect(sections.every(section => section.scrollWidth <= section.clientWidth + 1)).toBe(true);

    const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
    const changeHeight = (input: HTMLInputElement, value: string) => {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    expect(button('replaceSelected').disabled).toBe(true);
    changeHeight(document.querySelector<HTMLInputElement>('#selectedBuildingHeight')!, '55');
    button('replaceSelected').click();
    expect(app.scenario!.blocks[0].height).toBe(55);
    button('demolishSelected').click();
    expect(document.getElementById('selectedBuildingActions')!.hidden).toBe(true);
    expect(document.getElementById('newBuildingCard')!.hidden).toBe(false);
    expect(document.getElementById('selectedBuildingId')!.textContent).toBe('New building #site');
    expect(document.getElementById('designActions')!.hidden).toBe(true);
    expect(button('addVacantLot').hidden).toBe(false);
    const add = button('addScenarioBlock');
    const total = document.querySelector<HTMLOutputElement>('#designTotalHeight')!;
    const base = () => document.querySelector<HTMLInputElement>('#scenarioBlocks [name=height]')!;
    expect(total.value).toBe('Total height · 80 m');
    changeHeight(base(), '0');
    button('addVacantLot').click();
    expect(app.drawingFootprint).toBe(false);
    changeHeight(base(), '100');
    add.click();
    expect(total.value).toBe('Total height · 175 m');
    button('addVacantLot').click();
    expect(app.pending).toEqual([{ height: 100, width: 100, depth: 100 }, { height: 75, width: 85, depth: 85 }]);
    button('cancelTool').click();
    expect(app.drawingFootprint).toBe(false);
    expect(total.value).toBe('Total height · 175 m');
    button('addVacantLot').click();
    app.updateProposal(app.pending!, {});
    expect(button('addVacantLot').hidden).toBe(true);
    expect(document.getElementById('designActions')!.hidden).toBe(false);
    expect(button('applyDesign').disabled).toBe(true);
    changeHeight(base(), '90');
    expect(button('applyDesign').disabled).toBe(false);
    button('applyDesign').click();
    expect(app.scenario!.blocks[0].height).toBe(90);
    expect(button('applyDesign').disabled).toBe(true);
    button('closeBuilding').click();
    expect(sections[0].hidden).toBe(true);
    button('editSite').click();
    expect(sections[0].hidden).toBe(false);
    expect(total.value).toBe('Total height · 165 m');
    button('clearDesign').click();
    expect(total.value).toBe('Total height · 80 m');
    for (let i = 0; i < 6; i++) add.click();
    expect(add.disabled).toBe(true);
    expect(document.querySelectorAll('#scenarioBlocks fieldset')).toHaveLength(6);
    expect(document.querySelectorAll('#scenarioBlocks .block-remove-btn')).toHaveLength(6);
    expect(document.getElementById('designTotalHeight')!.textContent).toContain('Total height');
    expect(sections[0].scrollWidth).toBeLessThanOrEqual(sections[0].clientWidth + 1);

    // Exercise the mounted bindings as the container changes, independently of the browser viewport.
    inspector.style.width = '';
    const settle = async () => {
        // The overlay measures the exposed map after the inspector and pinned controls settle.
        for (let frame = 0; frame < 5; frame++) await new Promise(resolve => requestAnimationFrame(resolve));
    };
    const brand = document.querySelector<HTMLElement>('.brand-pill')!;
    const box = (el: Element) => el.getBoundingClientRect();
    const panel = document.getElementById('inspectorContent')!;
    const details = document.querySelector<HTMLDetailsElement>('#legendPanel details')!;
    const impactKey = document.getElementById('impactLegend')!;
    const display = document.querySelector<HTMLElement>('.display-card')!;
    const summary = details.querySelector('summary')!;
    expect(document.getElementById('toggleLegend')).toBeNull();
    expect(summary.textContent).toBe('Map legend');
    expect(summary.hidden).toBe(true);
    expect(details.open).toBe(true);
    expect(workspace.contains(details)).toBe(true);
    expect(box(impactKey).top).toBeGreaterThan(box(inspector).bottom);
    expect(inspector.contains(panel)).toBe(true);
    const checkMobileGuide = () => {
        const banner = box(guide.parentElement!);
        const modes = box(nav.closest('.mode-bar')!);
        const dropdown = nav.querySelector('select')!;
        if (!dropdown.hidden) expect(getComputedStyle(guide).fontSize).toBe(getComputedStyle(dropdown).fontSize);
        expect(banner.right).toBeLessThan(modes.left);
        expect(banner.top + banner.height / 2).toBeCloseTo(modes.top + modes.height / 2, 0);
        expect(box(guide).height).toBeCloseTo(parseFloat(getComputedStyle(guide).lineHeight), 0);
        expect(guide.scrollWidth).toBeLessThanOrEqual(guide.clientWidth + 1);
        expect(banner.bottom).toBeLessThan(box(display).top);
    };
    for (const [width, height] of [[440, 950], [390, 844], [320, 568], [844, 390]]) {
        document.body.style.width = width + 'px';
        document.body.style.height = height + 'px';
        await settle();
        const title = box(brand);
        expect(title.top).toBe(0);
        expect(title.left).toBe(0);
        expect(title.width).toBe(width);
        expect(brand.querySelector('button')).toBeNull();
        expect(title.bottom).toBeLessThanOrEqual(box(workspace).top);
        expect(inspector.inert).toBe(true);
        expect(toggle.hidden && close.hidden).toBe(true);
        const handle = document.querySelector<HTMLElement>('.autk-grid-rail .autk-resize-handle')!;
        const rail = document.querySelector<HTMLButtonElement>('.autk-grid-toggle')!;
        expect(rail.getAttribute('aria-expanded')).toBe('true');
        expect(handle.getAttribute('aria-orientation')).toBe('horizontal');
        const canvas = workspace.querySelector('canvas')!;
        const viewport = box(canvas);
        expect(viewport.top).toBe(title.bottom);
        expect(viewport.bottom).toBe(height);
        expect(viewport.width).toBe(width);
        expect(box(panel).bottom).toBeLessThanOrEqual(box(credits).top);
        expect(box(panel).width).toBeCloseTo(box(display).width, 0);
        expect(box(display).top).toBeGreaterThan(box(nav).bottom);
        checkMobileGuide();
        expect(box(display).bottom).toBeLessThan(box(handle).top);
        expect(document.querySelector('#plotBodyTable')).toBe(plotHost);
        expect(document.querySelectorAll('#scenarioBlocks fieldset')).toHaveLength(6);
        expect(display.scrollWidth).toBeLessThanOrEqual(display.clientWidth + 1);
        if (width === 390 || width === 320) {
            button('addVacantLot').click();
            await settle();
            expect(box(panel).height).toBe(0);
            expect(guide.textContent).toBe('Finish at start.');
            checkMobileGuide();
            expect(box(button('cancelTool')).height).toBeGreaterThan(0);
            expect(box(button('cancelTool')).bottom).toBeLessThan(box(display).top);
            button('cancelTool').click();
            await settle();
            expect(box(panel).height).toBeGreaterThan(0);
            expect(document.querySelectorAll('#scenarioBlocks fieldset')).toHaveLength(6);
        }
        const checkViewport = () => expect(box(canvas).toJSON()).toEqual(viewport.toJSON());
        checkViewport();
        expect(display.contains(details)).toBe(false);
        expect(summary.hidden || details.open).toBe(false);
        expect(box(summary).top).toBeGreaterThan(box(display).bottom);
        expect(box(summary).bottom).toBeLessThan(box(handle).top);
        summary.click();
        await settle();
        expect(details.open).toBe(true);
        expect(box(legend).height).toBe(0);
        expect(box(impactKey).height).toBeGreaterThan(0);
        expect(box(impactKey).top).toBeGreaterThan(box(display).bottom);
        expect(box(impactKey).bottom).toBeLessThan(box(handle).top);
        expect(box(display).top).toBeGreaterThan(box(nav).bottom);
        checkViewport();
        summary.click();
        await settle();
        // A long design already fills the available height. Shrink it, then restore automatic sizing.
        expect(overview.scrollHeight).toBeGreaterThan(overview.clientHeight);
        checkResultsScroll();
        const openTop = box(display).top;
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        expect(box(display).top).toBeGreaterThan(openTop);
        checkViewport();
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        expect(box(display).top).toBeCloseTo(openTop, 0);
        checkViewport();
        rail.click();
        expect(rail.textContent).toBe('Inspector');
        expect(box(panel).height).toBe(0);
        expect(box(display).height).toBeGreaterThan(0);
        expect(box(summary).top).toBeGreaterThan(box(display).bottom);
        expect(box(summary).bottom).toBeLessThan(box(rail).top);
        summary.click();
        await settle();
        expect(box(impactKey).bottom).toBeLessThan(box(rail).top);
        expect(box(panel).height).toBe(0);
        summary.click();
        await settle();
        expect(box(display).top).toBeGreaterThan(openTop);
        checkMobileGuide();
        checkViewport();
        rail.click();
        expect(box(display).top).toBeCloseTo(openTop, 0);
        checkViewport();
    }
    summary.click();
    document.body.style.width = '1100px';
    await settle();
    expect(inspector.contains(panel)).toBe(true);
    expect(workspace.contains(display)).toBe(true);
    expect(workspace.contains(details)).toBe(true);
    expect(summary.hidden && details.open).toBe(true);
    expect(box(impactKey).height).toBeGreaterThan(0);
    expect(toggle.hidden || close.hidden).toBe(false);
    expect(document.querySelector('.autk-grid-toggle')).toBeNull();
    expect(inspector.inert).toBe(false);
    expect(nav.querySelector('select')!.hidden).toBe(true);
    expect(guide.textContent).toContain('Define the building design');
    expect(box(guide).top).toBeGreaterThan(box(nav).bottom);
    expect(workspace.querySelector('.brand-pill')).toBe(brand);
    document.body.style.width = '390px';
    await settle();
    expect(details.open).toBe(true);
    expect(summary.hidden).toBe(false);
    dispose();
});
