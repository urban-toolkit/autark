import { expect, it } from 'vitest';
import { createComparison } from '../../../../src/taxivis/multiples';
import { createWorkspaceState } from '../../../../src/taxivis/state';
import { createWorkspaceLayout } from '../../../../src/taxivis/workspace';
import { createEngine } from '../../../../src/taxivis/engine';

function createFixture(root: HTMLElement) {
    const state = createWorkspaceState(root);
    const comparison = createComparison(state, createEngine(state));
    return { ...state, ...comparison, ...createWorkspaceLayout(state, comparison) };
}

async function addTaxiVisMarkup() {
    const response = await fetch('/usecases/src/taxivis/main.html');
    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    const main = page.querySelector('main')!;
    // The fixture starts after loading, when TaxiVis makes the workspace interactive.
    main.inert = false;
    return document.body.appendChild(main);
}

it('restores saved comparisons without a Compare maps button in the Plots drawer', async () => {
    const main = await addTaxiVisMarkup();
    const { S, syncSplit, mountWorkspace } = createFixture(main);
    let dispose: (() => void) | undefined;
    try {
        dispose = mountWorkspace().dispose;
        const showPlots = main.querySelector<HTMLButtonElement>('#toggle-plots-drawer')!;
        const plots = main.querySelector<HTMLElement>('#plots-drawer')!;
        const comparison = main.querySelector<HTMLElement>('#multiples')!;
        const ramp = comparison.querySelector<HTMLElement>('#mm-ramp')!;
        expect(ramp.style.backgroundImage).toContain('linear-gradient');
        expect(comparison.hidden).toBe(true);
        expect(plots.textContent?.includes('Compare maps')).toBe(false);

        S.split = 'day';
        syncSplit();
        expect(comparison.hidden).toBe(false);
        expect(main.querySelector<HTMLElement>('.autk-floating-layout')!.inert).toBe(true);

        [...comparison.querySelectorAll('button')].find(button => button.textContent === 'Close')!.click();
        expect(comparison.hidden).toBe(true);
        expect(document.activeElement).toBe(showPlots);
        expect(main.querySelector<HTMLElement>('.autk-floating-layout')!.inert).toBe(false);
    } finally {
        S.split = 'off';
        dispose?.();
        main.remove();
    }
});

it('keeps both drawers open independently and preserves the selected query tab', async () => {
    const main = await addTaxiVisMarkup();
    let dispose: (() => void) | undefined;
    let disposePicker: (() => void) | undefined;
    const { mountWorkspace, mountDatasetPicker } = createFixture(main);
    try {
        const workspace = mountWorkspace();
        dispose = workspace.dispose;
        disposePicker = mountDatasetPicker([
            { id: 'jan1', label: 'January sample', title: 'January', meta: 'january.json', window: ['2013-01-08T00:00', '2013-01-09T00:00'] },
        ], 'jan1');
        const [filters, queries] = main.querySelectorAll<HTMLButtonElement>('#query-drawer header [role="tab"]');
        const queriesPane = main.querySelector<HTMLElement>(`#${queries.getAttribute('aria-controls')}`)!;
        const filtersPane = main.querySelector<HTMLElement>(`#${filters.getAttribute('aria-controls')}`)!;
        const dataset = main.querySelector<HTMLSelectElement>('.map [data-slot="bottom-center"] #dataset')!;
        const time = filtersPane.querySelector<HTMLInputElement>('#t-start')!;
        const plots = main.querySelector<HTMLElement>('#plots-drawer')!;
        const queryDrawer = main.querySelector<HTMLElement>('#query-drawer')!;
        const showQueries = main.querySelector<HTMLButtonElement>('#toggle-query-drawer')!;
        const showPlots = main.querySelector<HTMLButtonElement>('#toggle-plots-drawer')!;

        const titleSlot = main.querySelector('[data-slot="top-left"]');
        expect(showQueries.textContent).toBe('Selection');
        expect(queryDrawer.getAttribute('aria-label')).toBe('Selection');
        expect(showQueries.closest('[data-slot]')).toBe(titleSlot);
        expect(showPlots.closest('[data-slot]')).toBe(titleSlot);
        expect(showQueries.closest('.autk-toggles')).toBe(showPlots.closest('.autk-toggles'));
        expect(showQueries.closest('.autk-toggles')).toBeTruthy();
        expect(titleSlot?.firstElementChild?.classList.contains('app-brand')).toBe(true);
        expect(queryDrawer.dataset.side).toBe('left');
        expect(plots.dataset.side).toBe('left');
        expect(queryDrawer.nextElementSibling).toBe(plots);
        expect(queryDrawer.inert).toBe(true);
        expect(plots.inert).toBe(true);
        showQueries.click();
        expect(queryDrawer.inert).toBe(false);
        expect(showQueries.getAttribute('aria-expanded')).toBe('true');
        expect(queryDrawer.querySelector('.autk-drawer-title')).toBeNull();
        expect(document.activeElement).toBe(filters);
        expect(queries.textContent).toBe('Queries');
        expect(filters.textContent).toBe('Filters');
        expect(filters.getAttribute('aria-selected')).toBe('true');
        expect(queriesPane.querySelector('#new-query')).toBeNull();
        expect(queriesPane.querySelector('.analysis-top #clear-queries')).toBeTruthy();
        expect(dataset.closest('.map-dataset-bar')?.querySelector('#export-csv')).toBeTruthy();
        expect(queriesPane.hidden).toBe(true);
        expect(dataset.value).toBe('jan1');

        expect(filtersPane.hidden).toBe(false);
        time.value = '2013-01-08T12:00';
        filters.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        expect(document.activeElement).toBe(queries);
        expect(queriesPane.hidden).toBe(false);
        expect(filtersPane.hidden).toBe(true);
        filters.click();
        expect(time.value).toBe('2013-01-08T12:00');
        expect(plots.closest('[role="tabpanel"]')).toBeNull();
        expect(dataset.closest('[role="tabpanel"]')).toBeNull();
        showPlots.click();
        expect(queryDrawer.inert).toBe(false);
        expect(plots.inert).toBe(false);
        expect(showQueries.getAttribute('aria-pressed')).toBe('true');
        expect(showPlots.getAttribute('aria-pressed')).toBe('true');
        expect(showQueries.getAttribute('aria-expanded')).toBe('true');
        filters.focus();
        expect(workspace.closeDrawer()).toBe(true);
        expect(queryDrawer.inert).toBe(true);
        expect(showQueries.getAttribute('aria-pressed')).toBe('false');
        expect(plots.inert).toBe(false);
        showQueries.click();
        expect(filters.getAttribute('aria-selected')).toBe('true');
        expect(time.value).toBe('2013-01-08T12:00');
        showPlots.click();
        expect(plots.inert).toBe(true);
        expect(queryDrawer.inert).toBe(false);
    } finally {
        disposePicker?.();
        dispose?.();
        main.remove();
    }
});

it('changes displayed endpoints across map modes without editing the query', async () => {
    const main = await addTaxiVisMarkup();
    const { S, hooks, newQuery, mountWorkspace, mountDisplayControls, syncDisplayMode } = createFixture(main);
    let dispose: (() => void) | undefined;
    let disposeDisplay: (() => void) | undefined;
    let refreshes = 0;
    hooks.refreshMap = async () => { refreshes++; };
    try {
        dispose = mountWorkspace().dispose;
        disposeDisplay = mountDisplayControls();
        const center = main.querySelector('.map [data-slot="top-center"]')!;
        const endpoints = center.querySelector('#role')!;
        const modes = [...center.querySelectorAll<HTMLButtonElement>('#show button')];
        const [pickups, dropoffs] = endpoints.querySelectorAll('button');
        expect([...endpoints.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Pickups', 'Dropoffs']);
        expect(pickups.getAttribute('aria-pressed')).toBe('true');
        expect(dropoffs.getAttribute('aria-pressed')).toBe('true');
        expect(modes.map(button => button.textContent)).toEqual(['Auto', 'Dots', 'Heat map', 'Neighborhoods']);

        pickups.click();
        expect(S.mapEndpoints).toBe('dropoff');
        expect(refreshes).toBe(1);
        expect(dropoffs.disabled).toBe(true);
        dropoffs.click();
        expect(S.mapEndpoints).toBe('dropoff');
        const query = newQuery();
        expect(query.role).toBe('both');

        modes[3].click();
        expect(S.showMode).toBe('hoods');
        expect(dropoffs.getAttribute('aria-pressed')).toBe('true');
        pickups.click();
        expect(query.role).toBe('both');
        dropoffs.click();
        expect(S.mapEndpoints).toBe('pickup');
        expect(query.role).toBe('both');

        S.showMode = 'heat';
        syncDisplayMode();
        expect(modes[2].getAttribute('aria-pressed')).toBe('true');
        expect(pickups.getAttribute('aria-pressed')).toBe('true');
    } finally {
        disposeDisplay?.();
        dispose?.();
        main.remove();
    }
});
