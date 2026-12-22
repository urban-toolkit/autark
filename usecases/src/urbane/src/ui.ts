import type { UrbaneApp } from './app';
import { setupCsv } from './ui/csv';
import { setupIndicators } from './ui/indicators';
import { setupProposal } from './ui/proposal';
import { createView, query, setupInspector } from './ui/workspace';

/** Connect the three workflow steps to the same app and URL-backed display settings. */
export function initUi(app: UrbaneApp): () => void {
  const view = createView();
  const levelButton = query<HTMLButtonElement>('levelBtn');
  const backButton = query<HTMLButtonElement>('backBtn');
  const proposalButton = query<HTMLButtonElement>('proposalBtn');
  const steps = [backButton, levelButton, proposalButton];
  const buildingLoader = query('buildingsLoading');
  const buildingLoaderStatus = query('buildingsLoadingStatus');
  const expandChart = query<HTMLButtonElement>('expandCompare');
  const basemap = query<HTMLInputElement>('showBasemap');
  const roads = query<HTMLInputElement>('showRoads');
  const status = query('operationStatus');

  let busy = false;
  const inspector = setupInspector(view, () => !app.drawingFootprint);
  const { thematic, refresh: refreshIndicators, dispose: disposeIndicators } = setupIndicators(app, view, act);
  const refreshCsv = setupCsv(app, act, refresh);
  const proposal = setupProposal(app, view, act);

  // Lock the workflow during joins or scoring. Camera and display actions can stay synchronous.
  async function act(action: () => void | Promise<void>, lock = false): Promise<void> {
    if (busy) return;
    status.hidden = true;
    status.textContent = '';
    if (lock) {
      busy = true;
      refresh();
    }
    try {
      await action();
    } catch (error) {
      if (app.scenario && app.scenario.analysis !== view.value.analysis) {
        view.set('analysis', app.scenario.analysis, { history: 'replace', source: 'ui' });
      }
      status.textContent = error instanceof Error ? error.message : String(error);
      status.hidden = false;
    } finally {
      if (lock) busy = false;
      refresh();
    }
  }

  roads.checked = view.value.roads;
  roads.addEventListener('change', () => {
    view.set('roads', roads.checked, { history: 'push', source: 'ui' });
    void act(() => app.setRoads(roads.checked));
  });
  basemap.checked = view.value.basemap === '1';
  const applyBasemap = () =>
    void act(() => {
      try {
        app.setBasemap(basemap.checked);
      } catch (error) {
        basemap.checked = false;
        throw error;
      }
    });
  basemap.addEventListener('change', () => {
    view.set('basemap', basemap.checked ? '1' : '0', { history: 'push', source: 'ui' });
    applyBasemap();
  });

  levelButton.addEventListener(
    'click',
    () =>
      void act(async () => {
        if (app.scenario) app.closeProposal();
        else if (app.currentLevel === 'neighborhoods') {
          buildingLoader.hidden = false;
          buildingLoaderStatus.textContent = 'Preparing buildings…';
          try {
            // Give the map overlay a paint before data preparation can occupy the main thread.
            await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            await app.drillDown(thematic.value);
            buildingLoaderStatus.textContent = 'Buildings ready.';
          } catch (error) {
            buildingLoaderStatus.textContent = '';
            throw error;
          } finally {
            buildingLoader.hidden = true;
          }
        }
      }, true),
  );
  backButton.addEventListener(
    'click',
    () =>
      void act(async () => {
        if (app.currentLevel !== 'neighborhoods') await app.drillUp(thematic.value);
      }, true),
  );
  proposalButton.addEventListener(
    'click',
    () =>
      void act(async () => {
        view.set('inspector', 'open');
        if (!app.scenario) {
          app.openProposal();
          proposal.resetEditor();
          if (view.value.analysis !== 'view') await app.setImpactAnalysis(view.value.analysis);
        }
      }, true),
  );
  expandChart.addEventListener('click', () => {
    const expanded = query('app').classList.toggle('compare-expanded');
    expandChart.textContent = expanded ? 'Compact' : 'Expand';
    expandChart.setAttribute('aria-pressed', String(expanded));
  });

  function refresh(): void {
    refreshIndicators(busy);
    refreshCsv(busy);
    const scenario = app.scenario;
    const neighborhoods = app.currentLevel === 'neighborhoods';
    const ids = neighborhoods ? app.selectedNeighIds : app.selectedBuildingIds;
    const names = neighborhoods ? [] : app.neighborhoodNames;
    const area = names.length === 1 ? names[0] : names.length > 1 ? `${names.length} neighborhoods` : 'Manhattan';
    query('scope').textContent = area;
    query('scope').title = area;
    const current = scenario ? proposalButton : neighborhoods ? backButton : levelButton;
    const stepIndex = steps.indexOf(current);
    for (const [index, step] of steps.entries()) {
      step.dataset.stepState = index < stepIndex ? 'complete' : index === stepIndex ? 'current' : 'upcoming';
      if (step === current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
    const instructions = [
      'Explore the map and charts to select a neighborhood that fits your goals.',
      'Compare buildings across the views to select a development site.',
      'Define the building design and compute its impact.',
    ];
    query('mapGuideText').textContent = app.drawingFootprint
      ? 'Click footprint vertices on the map · double-click or Enter to finish (Esc cancels).'
      : instructions[stepIndex];
    backButton.disabled = busy;
    levelButton.disabled = busy || (neighborhoods && !ids.length);
    proposalButton.disabled = busy || (!scenario && (neighborhoods || ids.length !== 1));
    levelButton.title = neighborhoods
      ? 'Select neighborhoods, then explore their buildings'
      : 'Return to building exploration';
    proposalButton.title = scenario ? 'Show proposal controls' : 'Select one building to test a replacement';
    query('exploreTools').hidden = !!scenario;
    query('impactViews').hidden = !scenario;

    query('tableHint').textContent = scenario ? 'Building indicators · site fixed' : '';
    expandChart.disabled = busy;
    basemap.disabled = busy;
    roads.disabled = busy || scenario?.analysis === 'sky';
    roads.title =
      scenario?.analysis === 'sky' ? 'Impact road segments are always shown during road sky-exposure analysis.' : '';
    query('app').classList.toggle('impact-mode', !!scenario);
    query('impactContent').hidden = !scenario;

    inspector.refresh(!!scenario, app.drawingFootprint);
    proposal.refresh();
  }

  // Tag the source so restoring browser history does not echo changes back to the map.
  app.onCameraEnd?.((cam) => {
    view.set('cam', cam, { history: 'replace', source: 'map' });
  });

  const off = view.onChange((next, prev, opts) => {
    if (opts.source !== 'ui') {
      if (opts.source !== 'app' && next.thematic !== prev.thematic) void act(() => app.updateThematic(next.thematic));
      if (next.basemap !== prev.basemap) {
        basemap.checked = next.basemap === '1';
        applyBasemap();
      }
      if (next.roads !== prev.roads) {
        roads.checked = next.roads;
        void act(() => app.setRoads(next.roads));
      }
      if (next.analysis !== prev.analysis && app.scenario) {
        void act(() => app.setImpactAnalysis(next.analysis));
      }
    }
    if (opts.source !== 'map' && next.cam !== prev.cam) {
      app.setCamera?.(next.cam);
    }
  });

  const initial = view.value;
  if (initial.thematic !== app.thematicColumn && !initial.thematic.startsWith('csv.')) {
    app.updateThematic(initial.thematic);
  }
  app.onChange = refresh;
  refresh();
  applyBasemap();
  if (view.value.roads) void act(() => app.setRoads(true));
  if (view.value.cam) app.setCamera?.(view.value.cam);
  return () => {
    off();
    inspector.dispose();
    proposal.dispose();
    disposeIndicators();
    if (app.onChange === refresh) app.onChange = () => {};
  };
}
