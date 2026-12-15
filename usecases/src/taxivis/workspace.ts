import { choices, choice, list } from '@urban-toolkit/autk-ui';
import { bar, drawer, floatingLayout, segmented, select, tabs, toggles } from '@urban-toolkit/autk-ui/dom';
import type { Dataset, WorkspaceState } from './state';
import type { createComparison } from './multiples';

const modeLabels = { auto: 'Auto', points: 'Dots', heat: 'Heat map', hoods: 'Neighborhoods' };
const endpointLabels = { pickup: 'Pickups', dropoff: 'Dropoffs' };
const tripEnds = ['pickup', 'dropoff'] as const;
export function createWorkspaceLayout(
  state: WorkspaceState,
  { mountComparison }: ReturnType<typeof createComparison>,
) {
  const { $, S, id, identify, hooks } = state;
  const endpoints = choices({ selected: list(choice(tripEnds, 'pickup'), tripEnds, { minimum: 1 }) });
  const display = choices({
    mode: choice(['auto', 'points', 'heat', 'hoods'], 'auto'),
  });

  function syncMapEndpoints() {
    endpoints.set('selected', S.mapEndpoints === 'both' ? tripEnds : [S.mapEndpoints], { source: 'app' });
  }

  function mountMapEndpoints() {
    syncMapEndpoints();
    const control = toggles(endpoints, 'selected', { label: 'Map endpoints', text: end => endpointLabels[end] });
    const toolbar = bar({ items: [control.element] });
    identify(toolbar.element, 'role');
    const off = endpoints.onChange((next, _, options) => {
      if (options.source === 'app') return;
      S.mapEndpoints = next.selected.length === 2 ? 'both' : next.selected[0];
      void hooks.refreshMap();
    });
    return {
      element: toolbar.element,
      dispose() {
        off();
        control.dispose();
        toolbar.dispose();
      },
    };
  }

  function syncDisplayMode() {
    display.set('mode', S.showMode, { source: 'app' });
  }

  function mountDisplayControls() {
    syncDisplayMode();
    const mode = segmented(display, 'mode', { label: 'Map display', text: value => modeLabels[value] });
    $('#show').replaceChildren(mode.element);
    const off = display.onChange((next, _, options) => {
      if (options.source === 'app') return;
      S.showMode = next.mode;
      void hooks.refreshMap();
    });
    return () => { off(); mode.dispose(); };
  }

  function mountDatasetPicker(datasets: readonly Dataset[], current: string) {
    const state = choices({ dataset: choice(datasets.map(dataset => dataset.id), current) });
    const labels = new Map(datasets.map(dataset => [dataset.id, dataset.label]));
    const picker = select(state, 'dataset', { label: 'Trip dataset', text: id => labels.get(id) ?? id });
    identify(picker.element, 'dataset');
    picker.element.setAttribute('aria-describedby', id('sample-note'));
    $('#dataset-picker').replaceChildren(picker.element);
    const off = state.onChange(next => {
      location.hash = new URLSearchParams({ data: next.dataset }).toString();
      location.reload();
    });
    return () => { off(); picker.dispose(); };
  }

  function mountWorkspace() {
    const map = $('.map');
    const analysis = $(':scope > aside');
    const canvas = $('canvas');
    const brand = $('.app-brand');
    const querySummary = $('.selection-panel');
    const charts = $('#analysis-charts');
    const filters = $('#analysis-filters');
    const datasetControl = $('.dataset-control');
    const mapEndpoints = mountMapEndpoints();
    const floating = floatingLayout();
    const drawerLabels = { 'query-drawer': 'Selection', 'plots-drawer': 'Plots' };
    const drawerState = choices({ open: list(choice(['query-drawer', 'plots-drawer'], 'query-drawer')) });
    const drawerToggles = toggles(drawerState, 'open', { label: 'Analysis drawers', text: id => drawerLabels[id] });
    const [queryToggle, plotsToggle] = drawerToggles.element.querySelectorAll('button');

    function analysisDrawer(id: keyof typeof drawerLabels, toggle: HTMLButtonElement) {
      const view = drawer({ title: drawerLabels[id], side: 'left', onOpenChange: open => {
        if (!open) drawerState.set('open', drawerState.value.open.filter(openId => openId !== id), { source: 'app' });
        toggle.setAttribute('aria-expanded', String(open));
      } });
      identify(view.element, id);
      view.element.classList.add('taxivis-drawer');
      identify(toggle, `toggle-${id}`);
      toggle.setAttribute('aria-controls', view.element.id);
      toggle.setAttribute('aria-expanded', 'false');
      return view;
    }

    const queries = analysisDrawer('query-drawer', queryToggle);
    const plots = analysisDrawer('plots-drawer', plotsToggle);
    const drawers = { 'query-drawer': queries, 'plots-drawer': plots };
    const closeDrawer = () => {
      const open = drawerState.value.open;
      const target = open.find(id => drawers[id].element.contains(document.activeElement)) ?? open[open.length - 1];
      if (!target) return false;
      drawers[target].setOpen(false);
      return true;
    };
    const offDrawers = drawerState.onChange((next, _, options) => {
      if (options.source === 'app') return;
      for (const id of drawerState.fields.open.options) {
        const view = drawers[id];
        const open = next.open.includes(id);
        if (view.isOpen() === open) continue;
        view.setOpen(open);
        if (open) {
          const focusTarget = view.header.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? view.closeButton;
          focusTarget.focus({ preventScroll: true });
        }
      }
    });
    const drawerActions = bar({ items: [drawerToggles.element] });
    drawerActions.element.classList.add('drawer-actions');
    const legend = bar();
    identify(legend.element, 'legend');
    legend.element.setAttribute('aria-label', 'Map legend');
    const dataset = bar({ items: [datasetControl, $('#export-csv')] });
    dataset.element.classList.add('map-dataset-bar');
    const modes = bar();
    identify(modes.element, 'show');
    const mapToolbar = document.createElement('div');
    mapToolbar.className = 'map-toolbar';
    mapToolbar.append(modes.element, mapEndpoints.element);

    floating.slots.topLeft.append(brand, drawerActions.element);
    floating.slots.topCenter.append(mapToolbar);
    floating.slots.bottomCenter.append(dataset.element);
    floating.slots.bottomLeft.append(legend.element);

    const queryTabs = tabs(choices({ tab: choice(['filters', 'queries'], 'filters') }), 'tab', {
      label: 'Trip query controls',
      text: tab => tab === 'queries' ? 'Queries' : 'Filters',
      className: 'query-tabs',
    });
    queryTabs.panels.queries.append(querySummary);
    queryTabs.panels.filters.append(filters);
    queries.header.replaceChildren(queryTabs.tablist, queries.closeButton);
    queries.body.append(queryTabs.element);
    plots.body.append(charts);
    const comparison = mountComparison();

    floating.stage.append(canvas);
    floating.element.append(queries.element, plots.element);
    map.prepend(floating.element);
    map.append(comparison.element);
    analysis.remove();
    const toolbarSlot = floating.slots.topCenter;
    const titleSlot = floating.slots.topLeft;
    const updateDrawerLayout = () => {
      const titleBottom = titleSlot.offsetTop + titleSlot.offsetHeight;
      floating.element.style.setProperty('--title-row-bottom', `${titleBottom}px`);
      const toolbarBottom = toolbarSlot.offsetTop + toolbarSlot.offsetHeight;
      floating.element.style.setProperty('--drawer-top', `${Math.max(titleBottom, toolbarBottom) + 10}px`);
      floating.element.style.setProperty('--queries-height', `${queries.element.getBoundingClientRect().height}px`);
    };
    const layoutObserver = new ResizeObserver(updateDrawerLayout);
    layoutObserver.observe(toolbarSlot);
    layoutObserver.observe(titleSlot);
    layoutObserver.observe(floating.element);
    layoutObserver.observe(queries.element);
    updateDrawerLayout();
    return {
      floating,
      closeDrawer,
      dispose() {
        layoutObserver.disconnect();
        mapEndpoints.dispose();
        comparison.dispose();
        legend.dispose();
        dataset.dispose();
        modes.dispose();
        queryTabs.dispose();
        offDrawers();
        drawerToggles.dispose();
        queries.dispose();
        plots.dispose();
        drawerActions.dispose();
        floating.dispose();
      },
    };
  }

  return { mountWorkspace, mountDisplayControls, mountDatasetPicker, syncMapEndpoints, syncDisplayMode };
}
