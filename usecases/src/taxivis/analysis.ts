import { Latest } from '@urban-toolkit/autk-ui';
import { AutkMap, MapEvent, type CameraEventData } from '@urban-toolkit/autk-map';
import { applyCameraPose, readCameraPose, type CameraPose } from '../shared/camera-param';
import { disposePlots } from './autkplot';
import { createEngine } from './engine';
import { createViewLink } from './link';
import { createMapView } from './mapview';
import { createComparison } from './multiples';
import { createPanels } from './panels';
import { createSelection } from './selection';
import { fmt, toInput, type WorkspaceState } from './state';
import { createTimecard } from './timecard';
import { createWiring } from './wire';
import { createWorkspaceLayout } from './workspace';

export interface WorkspaceSnapshot {
  view: string;
  camera: CameraPose | null;
}

export function createAnalysis(
  state: WorkspaceState,
  onChange: () => void,
  onCamera: (event: CameraEventData) => void,
) {
  const { $, S, root, hooks, queries, unwatch, setStatus } = state;
  const refreshes = new Latest();
  const events = new AbortController();
  const selections = createSelection(state);
  const mapView = createMapView(state);
  const time = createTimecard(state);
  const engine = createEngine(state);
  const panel = createPanels(state, selections, mapView, time);
  const comparison = createComparison(state, engine);
  const layout = createWorkspaceLayout(state, comparison);
  const workspace = layout.mountWorkspace();
  const link = createViewLink(state, selections);
  const wiring = createWiring(state, time, selections, panel, engine, comparison, onChange);
  let disposePicker: (() => void) | undefined;
  let disposeDisplay: (() => void) | undefined;
  let defaults: WorkspaceSnapshot;
  let hasMatchResults = false;

  async function refresh(initial = false, mapOnly = false) {
    if (events.signal.aborted || !S.map) return;
    const current = refreshes.start();
    const reuseMatches = mapOnly && hasMatchResults;
    if (!reuseMatches) {
      hasMatchResults = false;
      selections.syncQuerySelections();
      time.syncTime();
    }
    onChange();
    setStatus('Querying…');
    const t0 = performance.now();
    try {
      const results = await (reuseMatches
        ? engine.runMapQueries(S.last, () => !current())
        : engine.runQueries(() => !current()));
      if (!results || !current()) return;
      S.last = results;
      mapView.updateMapLayers(results);
      if (reuseMatches) panel.renderMapSummary();
      else {
        for (const result of results) if (result.q) result.q.count = result.count;
        panel.render();
        hasMatchResults = true;
      }
      const dots = results.reduce((total, result) => total + result.points.length, 0);
      const maps = results.filter(result => result.heat).length;
      const drawn = S.showMode === 'hoods' ? 'endpoints per neighborhood'
        : `${fmt(dots)} endpoints drawn as dots${maps ? `, ${maps} heat map${maps > 1 ? 's' : ''}` : ''}`;
      const filtered = S.brush || S.histogramBrush ? ' · filtered by plot selections' : '';
      setStatus(`${(performance.now() - t0).toFixed(0)} ms · ${drawn}${filtered}`);
      if (S.split !== 'off') await comparison.renderMultiples(current);
    } catch (error) {
      if (!current()) return;
      if (initial) throw error;
      console.error(error);
      setStatus('Query failed: ' + (error instanceof Error ? error.message : String(error)), true);
    }
  }
  hooks.refresh = refresh;
  hooks.refreshMap = () => refresh(false, true);

  function snapshot(): WorkspaceSnapshot {
    return { view: link.encodeState(), camera: S.map ? readCameraPose(S.map) : null };
  }

  function applySnapshot(saved: WorkspaceSnapshot) {
    if (!link.restoreState(saved.view)) link.restoreState(defaults.view);
    S.map.resetHover();
    const camera = saved.camera ?? defaults.camera;
    if (camera) applyCameraPose(S.map, camera);
    layout.syncMapEndpoints();
    layout.syncDisplayMode();
    panel.renderLegend();
    comparison.syncSplit();
    wiring.syncPlotControls();
  }

  return {
    state,
    floating: workspace.floating,
    link,
    snapshot,
    mountPicker() {
      disposePicker = layout.mountDatasetPicker(S.datasets, S.dataset.id);
    },
    cancelPending() {
      refreshes.cancel();
    },
    async start(saved: WorkspaceSnapshot | undefined, valid: () => boolean) {
      S.map = new AutkMap($<HTMLCanvasElement>('canvas'), {
        crs: S.grid.crs,
        showUi: { selection: true, selectionFlow: true },
        pickOn: 'click',
        selectionDrawing: { onRegion: selections.addPolygon, onArrow: selections.addArrow },
      });
      await S.map.init();
      if (events.signal.aborted) { S.map.destroy(); return; }
      mapView.addLayers();
      defaults = snapshot();
      S.map.events.on(MapEvent.CAMERA, onCamera);
      S.map.events.on(MapEvent.NAMED_SELECTION, ({ changed, selections: active }) => {
        if (!changed?.isEmpty || active.includes(changed)) return;
        const query = queries.find(candidate => candidate.sel === changed);
        if (query) selections.removeQuery(query);
      });
      disposeDisplay = layout.mountDisplayControls();
      time.wireRecurrent(events.signal);
      wiring.wireControls(workspace.closeDrawer, events.signal);
      $<HTMLInputElement>('#t-start').min = $<HTMLInputElement>('#t-end').min = toInput(S.domain[0]);
      $<HTMLInputElement>('#t-start').max = $<HTMLInputElement>('#t-end').max = toInput(S.domain[1]);
      if (!valid()) return;
      applySnapshot(saved ?? defaults);
      await refresh(true);
    },
    async restore(saved: WorkspaceSnapshot) {
      applySnapshot(saved);
      await refresh();
    },
    dispose() {
      events.abort();
      refreshes.cancel();
      for (const query of queries) unwatch(query);
      disposeDisplay?.();
      disposePicker?.();
      disposePlots(root);
      S.map?.destroy();
      workspace.dispose();
      root.remove();
    },
  };
}

export type Analysis = ReturnType<typeof createAnalysis>;
