import { button, kpiGrid, list, row as layoutRow } from '@urban-toolkit/autk-ui/dom';
import type { UrbaneApp } from '../app';
import type { Scenario } from '../app-scenario';
import { query, type RunAction, type View } from './workspace';
import {
  buildingId,
  defaultBlocks,
  impactClass,
  IMPACT_CHANGE_THRESHOLD,
  type ImpactView,
  type VisibilityChange,
} from '../compute-impact';
import { indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { PICK_ACTION, ROAD_IMPACT_RADIUS_METERS } from '../config';
import { createBuildingEditor } from '../../../shared/building-editor';
import { totalMassingHeight } from '../../../shared/building-massing';

/** Editing changes the proposed scene. Only an explicit run computes new measurements. */
export function setupProposal(app: UrbaneApp, view: View, act: RunAction) {
  const metrics = kpiGrid([], { size: 'compact' });
  let displayedChanges: VisibilityChange<string | AutkId>[] | undefined;
  const resultActions: ReturnType<typeof button>[] = [];
  const clearActions = () => {
    for (const action of resultActions) action.dispose();
    resultActions.length = 0;
  };
  metrics.element.id = 'impactMetrics';
  query('impactMetrics').replaceWith(metrics.element);
  const panel = query('designPanel');
  const editor = createBuildingEditor(panel);
  const editSite = query<HTMLButtonElement>('editSite');
  const resetFootprint = query<HTMLButtonElement>('resetFootprint');
  const cancelTool = query<HTMLButtonElement>('cancelTool');
  let displayed: Pick<Scenario, 'siteId' | 'blocks' | 'demolished' | 'customFootprint'> | undefined;
  const computeImpact = query<HTMLButtonElement>('computeImpact');
  const impactAnalysis = query<HTMLSelectElement>('impactAnalysis');
  impactAnalysis.addEventListener('change', () => {
    const analysis = impactAnalysis.value as 'view' | 'sky';
    view.set('analysis', analysis, { history: 'push', source: 'ui' });
    void act(() => app.setImpactAnalysis(analysis));
  });
  const viewButtons = [...query('impactViews').querySelectorAll<HTMLButtonElement>('button')];
  editor.replaceSelected.addEventListener('click', () => {
    if (editor.heightInput.reportValidity()) {
      void act(() => app.updateProposal(defaultBlocks(editor.heightInput.valueAsNumber), null));
    }
  });
  function cancelDrawing() {
    if (app.drawingFootprint) app.setFootprintDrawing(null);
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !app.drawingFootprint) return;
    event.preventDefault();
    event.stopPropagation();
    cancelDrawing();
  }
  document.addEventListener('keydown', onKey, true);
  cancelTool.addEventListener('click', cancelDrawing);
  editor.draw.addEventListener('click', () => {
    if (app.drawingFootprint) return cancelDrawing();
    const blocks = editor.readDesign();
    if (blocks) void act(() => app.setFootprintDrawing(blocks));
  });
  editor.close.addEventListener('click', () => {
    cancelDrawing();
    panel.hidden = true;
    editSite.hidden = false;
    editSite.focus();
  });
  editSite.addEventListener('click', () => {
    panel.hidden = false;
    editSite.hidden = true;
    editor.close.focus();
  });
  const demolish = () => void act(() => app.demolishSite());
  editor.demolish.addEventListener('click', demolish);
  editor.clear.addEventListener('click', demolish);
  resetFootprint.addEventListener('click', () => void act(() => {
    cancelDrawing();
    app.updateProposal(defaultBlocks(), null);
  }));
  editor.apply.addEventListener('click', () => {
    const blocks = editor.readDesign();
    if (blocks) void act(() => app.updateProposal(blocks));
  });
  computeImpact.addEventListener('click', () => void act(() => app.runImpact()));
  for (const button of viewButtons)
    button.addEventListener('click', () => app.setImpactView(button.dataset.view as ImpactView));

  function refresh() {
    const scenario = app.scenario;
    const sky = scenario?.analysis === 'sky';
    const impactChanges = sky
      ? (scenario?.skyChanges ?? [])
      : (scenario?.changes ?? []).filter((row) => row.id !== scenario?.siteId);
    renderSummary(impactChanges, sky);
    cancelTool.hidden = !app.drawingFootprint;
    if (!scenario) {
      displayed = undefined;
      displayedChanges = undefined;
      return;
    }

    refreshDesign(scenario);
    refreshAnalysis(scenario);
    renderResults(scenario, impactChanges);
  }

  function renderSummary(impactChanges: VisibilityChange<string | AutkId>[], sky: boolean) {
    query('impactTargetKey').hidden = sky;
    query('impactNeutralKey').textContent = sky ? 'No change' : 'Other buildings';
    query('impactUnmeasuredKey').hidden = !sky;

    const counts = { Loss: 0, Gain: 0, 'No measured change': 0 };
    for (const { delta } of impactChanges) {
      const kind = impactClass(delta);
      if (kind !== 'Not analyzed' && kind !== 'View target') counts[kind]++;
    }
    const total = counts.Loss + counts.Gain + counts['No measured change'];
    metrics.render([
      { label: 'Loss', value: String(counts.Loss), tone: 'loss' },
      { label: 'Gain', value: String(counts.Gain), tone: 'gain' },
      { label: 'No change', value: String(counts['No measured change']) },
      { label: 'Analyzed', value: String(total) },
    ]);
  }

  function refreshDesign(scenario: Scenario) {
    editor.draw.setAttribute('aria-pressed', String(app.drawingFootprint));
    resetFootprint.disabled = !scenario.customFootprint && !scenario.demolished &&
      totalMassingHeight(scenario.blocks) === defaultBlocks()[0].height;
    // Target, analysis, and camera changes must leave in-progress edits intact.
    if (displayed?.siteId === scenario.siteId && displayed.blocks === scenario.blocks &&
        displayed.demolished === scenario.demolished && displayed.customFootprint === scenario.customFootprint) return;
    const { siteId, blocks, demolished, customFootprint } = scenario;
    displayed = { siteId, blocks, demolished, customFootprint };
    editSite.hidden = true;
    editSite.textContent = 'Edit building #' + siteId;
    panel.title = buildingTitle(scenario, siteId);
    if (demolished) editor.show(siteId, { kind: 'vacant' });
    else if (customFootprint) editor.show(siteId, { kind: 'built', blocks });
    else editor.show(siteId, { kind: 'existing', height: totalMassingHeight(blocks) });
  }

  function refreshAnalysis(scenario: Scenario) {
    const sky = scenario.analysis === 'sky';
    impactAnalysis.value = scenario.analysis;
    query('impactLegendTitle').textContent = impactAnalysis.selectedOptions[0].textContent;
    const target = query('targetStatus');
    if (scenario.loadingRoads) {
      target.textContent = 'Finding nearby road segments…';
    } else if (sky) {
      target.textContent = `${scenario.roads.features.length} road segments within ${ROAD_IMPACT_RADIUS_METERS} m · no target needed`;
    } else {
      target.textContent = scenario.targetId
        ? `Target: ${buildingTitle(scenario, scenario.targetId)}`
        : `${PICK_ACTION} a target building`;
    }
    computeImpact.disabled = scenario.running || (sky ? !scenario.roads.features.length : !scenario.targetId);
    for (const button of viewButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.view === scenario.view));
    }
  }

  function buildingTitle(scenario: Scenario, id: string): string {
    const feature = scenario.context.features.find((row) => buildingId(row) === id);
    const properties = feature?.properties ?? (id === scenario.siteId ? scenario.site.properties : undefined);
    return (
      properties?.name ||
      [properties?.['addr:housenumber'], properties?.['addr:street']].filter(Boolean).join(' ') ||
      `Building ${id}`
    );
  }

  function renderResults(scenario: Scenario, impactChanges: VisibilityChange<string | AutkId>[]) {
    const sky = scenario.analysis === 'sky';
    const computed = sky ? scenario.skyComputed : scenario.computed;
    const changes = impactChanges.filter(({ delta }) => {
      const kind = impactClass(delta);
      return kind === 'Loss' || kind === 'Gain';
    });
    query('resultPanel').hidden = !computed;
    const status = query('impactStatus');
    status.textContent = '';
    if (scenario.running) {
      status.textContent = sky ? 'Computing sky exposure…' : 'Computing sampled visibility…';
    } else if (computed && !changes.length) {
      status.textContent = `No changes exceed ${IMPACT_CHANGE_THRESHOLD} percentage point.`;
    }

    const results = query('impactResults');
    // Keep focus and scroll position when the map refreshes the same measurements.
    const source = sky ? scenario.skyChanges : scenario.changes;
    if (computed && displayedChanges === source) return;
    clearActions();
    if (!computed || !changes.length) {
      displayedChanges = undefined;
      results.replaceChildren();
      return;
    }
    const roads = sky ? indexFeatures(scenario.roads) : undefined;
    for (const row of changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))) {
      const action = button({
        label: '',
        className: 'autk-card-action',
        onClick: () => app.highlightImpactResult(row.id),
      });
      const label = typeof row.id === 'number'
        ? `${roads?.get(row.id)?.properties?.name || 'Road'} · segment ${row.id}`
        : buildingTitle(scenario, row.id);
      const name = document.createElement('strong');
      name.textContent = label;
      const comparison = document.createElement('span');
      comparison.textContent = `${row.existing.toFixed(1)}% → ${row.proposed.toFixed(1)}%`;
      const delta = document.createElement('span');
      delta.className = `result-delta ${row.delta < 0 ? 'loss' : 'gain'}`;
      delta.textContent = `${row.delta >= 0 ? '+' : ''}${row.delta.toFixed(1)} percentage points`;
      const values = layoutRow([comparison, delta], { align: 'between' });
      values.element.classList.add('autk-note', 'result-values');
      action.element.append(name, values.element);
      if (row.coverage) {
        const share = document.createElement('small');
        share.textContent = `Image share ${row.coverage.existing.toFixed(3)}% → ${row.coverage.proposed.toFixed(3)}%`;
        action.element.append(share);
      }
      resultActions.push(action);
    }
    const label = sky ? 'Impacted road segments' : 'Impacted buildings';
    results.replaceChildren(list(resultActions, { ordered: true, label }).element);
    displayedChanges = source;
    results.scrollTop = 0;
    query('impactOverview').scrollTop = 0;
  }

  return {
    refresh,
    dispose() {
      document.removeEventListener('keydown', onKey, true);
      clearActions();
    },
  };
}
