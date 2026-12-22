import { button, emptyState, kpiGrid, list, row as layoutRow } from '@urban-toolkit/autk-ui/dom';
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
import { ROAD_IMPACT_ID, ROAD_IMPACT_RADIUS_METERS } from '../config';
import { createMassingEditor, totalMassingHeight, type MassingBlock } from '../../../shared/building-massing';

/** Editing changes the proposed scene. Only an explicit run computes new measurements. */
export function setupProposal(app: UrbaneApp, view: View, act: RunAction) {
  const impactContext = query('impactContext');
  const metrics = kpiGrid();
  const resultActions: ReturnType<typeof button>[] = [];
  const clearActions = () => {
    for (const action of resultActions) action.dispose();
    resultActions.length = 0;
  };
  metrics.element.id = 'impactMetrics';
  metrics.element.classList.add('impact-metrics');
  query('impactMetrics').replaceWith(metrics.element);
  const drawFootprint = query<HTMLButtonElement>('drawFootprint');
  const demolishSite = query<HTMLButtonElement>('demolishSite');
  const resetFootprint = query<HTMLButtonElement>('resetFootprint');
  const siteHeightInput = query<HTMLInputElement>('siteHeightInput');
  const applySiteHeight = query<HTMLButtonElement>('applySiteHeight');
  const selectedSiteCard = query('selectedSiteCard');
  const newBuildingCard = query('newBuildingCard');
  const applyProposalBlocks = query<HTMLButtonElement>('applyProposalBlocks');
  const proposalHeightLabel = query('proposalHeightLabel');
  const computeImpact = query<HTMLButtonElement>('computeImpact');
  const impactAnalysis = query<HTMLSelectElement>('impactAnalysis');
  impactAnalysis.addEventListener('change', () => {
    const analysis = impactAnalysis.value as 'view' | 'sky';
    view.set('analysis', analysis, { history: 'push', source: 'ui' });
    void act(() => app.setImpactAnalysis(analysis));
  });
  const viewButtons = [...query('impactViews').querySelectorAll<HTMLButtonElement>('button')];
  const blockHost = query('proposalBlocks');
  const addBlock = query<HTMLButtonElement>('addBlock');
  const syncProposalHeight = (blocks: readonly MassingBlock[]) => {
    proposalHeightLabel.textContent = String(Math.max(1, Math.round(totalMassingHeight(blocks))));
  };
  const massingEditor = createMassingEditor(blockHost, addBlock, defaultBlocks(), syncProposalHeight);
  syncProposalHeight(massingEditor.readBlocks());
  applySiteHeight.addEventListener(
    'click',
    () =>
      void act(() => {
        const height = Math.max(1, Math.min(1000, Math.round(Number(siteHeightInput.value) || 40)));
        siteHeightInput.value = String(height);
        const blocks: MassingBlock[] = [{ height, width: 100, depth: 100 }];
        massingEditor.setBlocks(blocks);
        syncProposalHeight(blocks);
        app.updateProposal(blocks, null);
      }),
  );
  drawFootprint.addEventListener('click', () => {
    app.setFootprintDrawing(!app.drawingFootprint);
  });
  demolishSite.addEventListener(
    'click',
    () =>
      void act(() => {
        app.demolishSite();
      }),
  );
  resetFootprint.addEventListener(
    'click',
    () =>
      void act(() => {
        const blocks = defaultBlocks();
        massingEditor.setBlocks(blocks);
        syncProposalHeight(blocks);
        app.setFootprintDrawing(false);
        app.updateProposal(blocks, null);
      }),
  );
  query<HTMLFormElement>('proposalForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void act(() => app.updateProposal(massingEditor.readBlocks()));
  });
  computeImpact.addEventListener('click', () => void act(() => app.runImpact()));
  for (const button of viewButtons)
    button.addEventListener('click', () => app.setImpactView(button.dataset.view as ImpactView));

  function refresh() {
    const scenario = app.scenario;
    impactContext.hidden = !scenario;
    const sky = scenario?.analysis === 'sky';
    const impactChanges = sky
      ? (scenario?.skyChanges ?? [])
      : (scenario?.changes ?? []).filter((row) => row.id !== scenario?.siteId);
    renderSummary(impactChanges, sky);
    if (!scenario) return;

    refreshDesign(scenario);
    refreshAnalysis(scenario);
    renderResults(scenario, impactChanges);
  }

  function renderSummary(impactChanges: VisibilityChange[], sky: boolean) {
    query('impactMeasure').textContent =
      `${sky ? 'Sky-exposure' : 'Sampled visibility'} change · only absolute changes greater than ${IMPACT_CHANGE_THRESHOLD} percentage point are shown.`;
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
    drawFootprint.setAttribute('aria-pressed', String(app.drawingFootprint));
    const showNewBuilding = Boolean(scenario.demolished || scenario.customFootprint);
    selectedSiteCard.hidden = showNewBuilding;
    newBuildingCard.hidden = !showNewBuilding;
    applyProposalBlocks.hidden = !scenario.customFootprint;
    if (!scenario.demolished && document.activeElement !== siteHeightInput) {
      siteHeightInput.value = String(Math.max(1, Math.round(totalMassingHeight(scenario.blocks))));
    }
    resetFootprint.hidden = !scenario.customFootprint && !scenario.demolished;

    query('siteStatus').textContent = buildingTitle(scenario, scenario.siteId);
    if (scenario.demolished) {
      query('modelDetails').textContent = 'Demolished (vacant lot)';
    } else {
      const height = totalMassingHeight(scenario.blocks);
      const footprintLabel = scenario.customFootprint ? 'Drawn footprint' : 'Original footprint';
      query('modelDetails').textContent =
        `${footprintLabel} · ${scenario.blocks.length} ${scenario.blocks.length === 1 ? 'block' : 'blocks'} · ${height.toFixed(1)} m`;
    }
  }

  function refreshAnalysis(scenario: Scenario) {
    const sky = scenario.analysis === 'sky';
    const computed = sky ? scenario.skyComputed : scenario.computed;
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
        : 'Double-click a target building';
    }
    computeImpact.disabled = scenario.running || (sky ? !scenario.roads.features.length : !scenario.targetId);
    for (const button of viewButtons) {
      button.disabled = button.dataset.view === 'difference' && !computed;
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

  function renderResults(scenario: Scenario, impactChanges: VisibilityChange[]) {
    const sky = scenario.analysis === 'sky';
    const computed = sky ? scenario.skyComputed : scenario.computed;
    const changes = impactChanges.filter(({ delta }) => {
      const kind = impactClass(delta);
      return kind === 'Loss' || kind === 'Gain';
    });
    const status = query('impactStatus');
    status.textContent = '';
    if (scenario.running) {
      status.textContent = sky ? 'Computing sky exposure…' : 'Computing sampled visibility…';
    } else if (computed && !changes.length) {
      status.textContent = `No changes exceed ${IMPACT_CHANGE_THRESHOLD} percentage point.`;
    }

    const results = query('impactResults');
    clearActions();
    results.replaceChildren();
    if (!computed || !changes.length) {
      const title = scenario.running
        ? 'The results will appear here when the analysis finishes.'
        : computed
          ? 'No surrounding elements exceed the impact threshold.'
          : 'Compute an impact analysis to see the impacted elements.';
      results.append(emptyState({ title }).element);
      return;
    }

    const heading = document.createElement('p');
    heading.className = 'autk-note';
    heading.textContent = `Impacted ${sky ? 'road segments' : 'buildings'} (${changes.length}) · percentage points`;
    for (const row of changes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))) {
      const action = button({
        label: '',
        className: 'autk-card-action',
        onClick: () => app.highlightImpactResult(row.id),
      });
      const road = sky
        ? scenario.roads.features.find((feature) => feature.properties?.[ROAD_IMPACT_ID] === row.id)
        : undefined;
      const label = sky
        ? `${road?.properties?.name || 'Road'} · segment ${Number(row.id) + 1}`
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
    results.append(heading, list(resultActions, { ordered: true, label: heading.textContent }).element);
  }

  return { refresh, resetEditor: () => massingEditor.setBlocks(defaultBlocks()), dispose: clearActions };
}
