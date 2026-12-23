import { ensureAutkIds } from '@urban-toolkit/autk-core';
import { bindUrl, choices, custom, type Current } from '@urban-toolkit/autk-ui';
import { bar, button, iconButton, loadingOverlay } from '@urban-toolkit/autk-ui/dom';
import { AutkDb } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../shared/duckdb';
import type { CameraEventData } from '@urban-toolkit/autk-map';
import type { FeatureCollection, Geometry } from 'geojson';
import { applyCameraPose, cameraParam, readCameraPose } from '../shared/camera-param';
import { createAnalysis, type Analysis, type WorkspaceSnapshot } from './analysis';
import { workspaceNavigation } from './navigation';
import { HEAT_RES } from './config';
import { assetUrl, readJson } from './data';
import { createWorkspaceState, fmt, type Dataset, type Meta, type WorkspaceState } from './state';

const startup = loadingOverlay({ title: 'Preparing TaxiVis', fullViewport: true });
const camera = cameraParam();

interface Comparison {
  second: WorkspaceSnapshot;
  linked: boolean;
  active: 0 | 1;
}

function readComparison(raw: string | null): Comparison | null {
  if (!raw?.startsWith('1:')) return null;
  try {
    const value = JSON.parse(raw.slice(2));
    if (typeof value?.view !== 'string' || typeof value.linked !== 'boolean') return null;
    return {
      second: { view: value.view, camera: camera.parse(typeof value.camera === 'string' ? value.camera : null) },
      linked: value.linked,
      active: value.active === 1 ? 1 : 0,
    };
  } catch {
    return null;
  }
}

const urlState = choices({
  data: custom(raw => raw || null, value => value),
  view: custom(raw => raw?.startsWith('1:') ? raw : null, value => value),
  cam: camera,
  compare: custom(readComparison, value => value && '1:' + JSON.stringify({
    view: value.second.view, camera: camera.format(value.second.camera), linked: value.linked, active: value.active,
  })),
});

function showStartupError(error: unknown, state?: WorkspaceState) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(error);
  state?.setStatus('Failed: ' + message, true);
  startup.showError(message, '');
  const actions = document.createElement('div');
  actions.className = 'startup-recovery';
  actions.append(button({ label: 'Retry', onClick: () => location.reload() }).element);
  const dataset = state?.$<HTMLSelectElement>('#dataset');
  if (dataset?.options.length) {
    actions.append(button({
      label: 'Choose another dataset',
      onClick: () => {
        actions.replaceChildren(state!.$('.dataset-control'));
        dataset.focus();
      },
    }).element);
  }
  startup.element.querySelector('.autk-loading-box')?.append(actions);
  actions.querySelector('button')?.focus();
}


/** The database: neighborhoods and trips loaded as tables, and the neighborhoods as map geometry. */
async function loadData({ S, setStatus, hoodFeature, hoodCodes }: WorkspaceState) {
  startup.setState('Starting the in-browser database…');
  setStatus('Starting the database…');
  S.db = new AutkDb();
  await initializeUseCaseDb(S.db);
  await S.db.loadGeojson({ geojsonFileUrl: assetUrl('neighborhoods.geojson'), outputTableName: 'neighborhoods' });
  // A dataset that is listed but not downloaded: say how to get it, instead of failing inside the database.
  const head = await fetch(assetUrl(S.meta.file), { method: 'HEAD' });
  if (!head.ok || (head.headers.get('content-type') ?? '').includes('text/html')) {
    throw new Error(`${S.meta.file} is not downloaded. Run "npm run fetch:taxivis -w usecases -- ${S.dataset.id}", or pick the included 1% sample in the Data menu.`);
  }
  startup.setState(`Loading ${fmt(S.meta.rows)} trips…`, 'Reading the selected trip dataset.');
  setStatus(`Loading ${fmt(S.meta.rows)} trips…`);
  await S.db.loadCsv({ csvFileUrl: assetUrl(S.meta.file), outputTableName: 'trips' });

  S.rawHoods = await readJson<FeatureCollection<Geometry>>('neighborhoods.geojson');
  S.hoods = await S.db.getLayer('neighborhoods') as FeatureCollection<Geometry>;
  const hb = (S.hoods.bbox as number[]).slice(0, 4);
  S.heatBbox = hb;
  S.grid = { crs: S.db.getWorkspaceConfiguration().crs, x0: hb[0], y0: hb[1], cw: (hb[2] - hb[0]) / HEAT_RES, ch: (hb[3] - hb[1]) / HEAT_RES, res: HEAT_RES };
  const inputCodes = new Set(S.rawHoods.features.map(feature => Number(feature.properties?.id)));
  if (inputCodes.size !== S.rawHoods.features.length || inputCodes.has(0) ||
      S.hoods.features.length !== S.rawHoods.features.length) {
    throw new Error('TaxiVis neighborhood IDs are missing or duplicated.');
  }
  ensureAutkIds(S.hoods).features.forEach(feature => {
    const code = Number(feature.properties?.id);
    if (!Number.isSafeInteger(code) || code <= 0 || !inputCodes.delete(code)) {
      throw new Error('TaxiVis neighborhood IDs do not match the projected map.');
    }
    hoodFeature.set(code, feature);
    hoodCodes.set(feature.autkId, code);
    S.hoodNames[code - 1] = String(feature.properties?.name ?? `#${code}`);
  });
}


function workspaceMarkup(template: HTMLElement, prefix: string) {
  const root = document.createElement('section');
  root.className = 'taxivis-workspace';
  root.append(...Array.from(template.children, child => child.cloneNode(true)));
  for (const element of root.querySelectorAll<HTMLElement>('[id]')) {
    element.dataset.taxiId = element.id;
    element.id = prefix + element.id;
  }
  for (const attr of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls']) {
    for (const element of root.querySelectorAll(`[${attr}]`)) {
      element.setAttribute(attr, element.getAttribute(attr)!.split(/\s+/).map(id => prefix + id).join(' '));
    }
  }
  return root;
}

const day = (iso: string) => Date.parse(iso + 'Z') / 1000;

function workspaceIcon(pathData: string) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathData);
  svg.append(path);
  return { svg, path };
}

async function main() {
  const main = document.querySelector('main')!;
  const template = main.cloneNode(true) as HTMLElement;
  const stage = document.createElement('div');
  stage.className = 'taxivis-workspaces';
  startup.setState('Reading the dataset catalog…');
  document.getElementById('startup-loading')!.replaceWith(startup.element);
  if (!navigator.gpu) throw new Error('TaxiVis requires WebGPU. Open it in a WebGPU-enabled browser.');

  const analyses: Analysis[] = [];
  let nextNumber = 0;
  let active = 0;
  let linked = false;
  let ready = false;
  let busy = false;
  let closed = false;
  const navigation = workspaceNavigation();
  let pending = Promise.resolve();
  const events = new AbortController();
  const workspaceActions = new Map<Analysis, ReturnType<typeof mountWorkspaceActions>>();
  main.replaceChildren(stage);

  function mountWorkspaceActions(analysis: Analysis) {
    const { slots } = analysis.floating;
    const addIcon = 'M8 4h10a2 2 0 0 1 2 2v10 M14 8H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2z M10 11.5v5 M7.5 14h5';
    const closeIcon = 'm6 6 12 12M18 6 6 18';
    const { svg: icon, path } = workspaceIcon(addIcon);
    const trigger = iconButton({
      label: 'Add workspace', title: 'Add workspace', icon,
      onClick: () => {
        if (analyses.length === 2) closeWorkspace();
        else addWorkspace();
      },
    });
    const switchWorkspace = iconButton({
      label: 'Switch workspace',
      className: 'workspace-switch',
      icon: workspaceIcon('M4 8h15m-4-4 4 4-4 4 M20 16H5m4-4-4 4 4 4').svg,
      onClick: () => {
        const target = analyses.find(other => other !== analysis);
        if (!target) return;
        activate(target);
        workspaceActions.get(target)?.trigger.focus({ preventScroll: true });
      },
    });
    const link = iconButton({
      label: 'Link maps', title: 'Link maps',
      className: 'workspace-link',
      icon: workspaceIcon('M9 8H6a4 4 0 0 0 0 8h3 M15 8h3a4 4 0 0 1 0 8h-3 M8 12h8').svg,
      onClick: () => {
        linked = !linked;
        if (linked) syncCamera(analysis);
        syncToolbar();
        save();
      },
    });
    function closeWorkspace() {
      queue(async () => {
        const index = analyses.indexOf(analysis);
        if (index < 0 || analyses.length !== 2) return;
        disposeAnalysis(analyses.splice(index, 1)[0]);
        active = 0;
        linked = false;
        syncToolbar();
        workspaceActions.get(analyses[0])?.trigger.focus({ preventScroll: true });
      });
    }
    const controls = [switchWorkspace.element, link.element, trigger.element];
    for (const control of controls) control.classList.remove('autk-btn');
    const toolbar = bar({ items: controls, ariaLabel: 'Workspace controls' });
    toolbar.element.classList.add('workspace-actions');
    toolbar.element.setAttribute('aria-orientation', 'vertical');
    slots.bottomRight.append(toolbar.element);
    return {
      trigger: trigger.element,
      sync(comparing: boolean, index: number) {
        const label = comparing ? 'Close workspace' : 'Add workspace';
        trigger.element.setAttribute('aria-label', label);
        trigger.element.title = label;
        path.setAttribute('d', comparing ? closeIcon : addIcon);
        trigger.element.disabled = busy;
        switchWorkspace.element.disabled = link.element.disabled = busy;
        switchWorkspace.element.hidden = link.element.hidden = !comparing;
        const switchLabel = index === 0 ? 'Switch to Workspace 2' : 'Switch to Workspace 1';
        switchWorkspace.element.setAttribute('aria-label', switchLabel);
        switchWorkspace.element.title = switchLabel;
        link.element.setAttribute('aria-pressed', String(linked));
        link.element.title = linked ? 'Unlink maps' : 'Link maps';
      },
      dispose() {
        toolbar.dispose();
        for (const control of [trigger, switchWorkspace, link]) control.dispose();
      },
    };
  }

  function disposeAnalysis(analysis: Analysis) {
    workspaceActions.get(analysis)?.dispose();
    workspaceActions.delete(analysis);
    analysis.dispose();
  }

  function save(history: 'push' | 'replace' = 'push') {
    if (!ready || busy || !analyses.length) return;
    const first = analyses[0].snapshot();
    urlState.update({
      view: '1:' + first.view,
      cam: first.camera,
      compare: analyses.length === 2 ? { second: analyses[1].snapshot(), linked, active: active === 1 ? 1 : 0 } : null,
    }, { history });
  }

  function syncCamera(source: Analysis) {
    const other = analyses.find(analysis => analysis !== source);
    if (other?.state.S.map) applyCameraPose(other.state.S.map, readCameraPose(source.state.S.map));
  }

  function cameraChanged(source: Analysis, event: CameraEventData) {
    if (busy || !ready) return;
    if (linked && event.phase !== 'start') syncCamera(source);
    if (event.phase === 'end') save('replace');
  }

  function syncToolbar() {
    const comparing = analyses.length === 2;
    const layoutChanged = stage.dataset.comparing !== String(comparing);
    stage.dataset.comparing = String(comparing);
    analyses.forEach((analysis, index) => {
      analysis.state.root.dataset.active = String(index === active);
      analysis.state.root.setAttribute('aria-label', comparing ? `Workspace ${index + 1}` : 'TaxiVis workspace');
      const title = analysis.state.root.querySelector('.app-brand .autk-brand-title');
      if (title) title.textContent = comparing ? `Workspace ${index + 1}` : 'TaxiVis';
      workspaceActions.get(analysis)?.sync(comparing, index);
    });
    if (layoutChanged) {
      for (const { state } of analyses) state.S.map?.resize();
    }
  }

  function activate(analysis: Analysis) {
    const index = analyses.indexOf(analysis);
    if (index < 0 || index === active) return;
    // The native drawing tools listen for Enter and Escape on the document.
    analyses[active]?.state.S.map?.setSelectionTool('none');
    active = index;
    syncToolbar();
    save('replace');
  }

  function mountAnalysis() {
    const number = nextNumber++;
    const prefix = number === 0 ? '' : `workspace-${number + 1}-`;
    const root = workspaceMarkup(template, prefix);
    stage.append(root);
    const state = createWorkspaceState(root, prefix);
    const analysis = createAnalysis(state, save, event => cameraChanged(analysis, event));
    root.addEventListener('pointerdown', () => activate(analysis), { capture: true });
    root.addEventListener('focusin', () => activate(analysis));
    workspaceActions.set(analysis, mountWorkspaceActions(analysis));
    analyses.push(analysis);
    syncToolbar();
    return analysis;
  }

  const first = mountAnalysis();
  const { S } = first.state;
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    closed = true;
    navigation.dispose();
    events.abort();
    for (const analysis of analyses) disposeAnalysis(analysis);
    void S.db?.destroy();
  }, { signal: events.signal });
  S.datasets = await readJson<Dataset[]>('datasets.json');
  const named = new URLSearchParams(location.hash.slice(1)).get('data');
  S.dataset = S.datasets.find(dataset => dataset.id === named) ?? S.datasets[0];
  first.mountPicker();
  S.meta = { ...S.meta, ...await readJson<Meta>(S.dataset.meta) };
  S.domain = [day(S.meta.start + 'T00:00'), day(S.meta.end + 'T00:00')];
  setDatasetNotes(first.state);

  function setDatasetNotes(state: WorkspaceState) {
    const { S: data, $ } = state;
    data.time.win = { start: day(data.dataset.window[0]), end: day(data.dataset.window[1]) };
    $('#sample-note').textContent = data.meta.rate < 1
      ? `${fmt(data.meta.rows)} trips · ${(data.meta.rate * 100).toFixed(0)}% sample`
      : `${fmt(data.meta.rows)} trips · full dataset`;
  }

  function mountSecond() {
    const second = mountAnalysis();
    const { S: data, hoodFeature } = second.state;
    Object.assign(data, {
      datasets: S.datasets, dataset: S.dataset, db: S.db, domain: S.domain, meta: S.meta,
      hoodNames: S.hoodNames, hoods: S.hoods, rawHoods: S.rawHoods, grid: S.grid, heatBbox: S.heatBbox,
    });
    for (const [id, feature] of first.state.hoodFeature) hoodFeature.set(id, feature);
    for (const [id, code] of first.state.hoodCodes) second.state.hoodCodes.set(id, code);
    second.mountPicker();
    setDatasetNotes(second.state);
    return second;
  }

  function queue(operation: (valid: Current) => Promise<void>, saveAfter = true) {
    const valid = navigation.current;
    pending = pending.then(async () => {
      if (!valid()) return;
      busy = true;
      syncToolbar();
      try {
        await operation(valid);
      } catch (error) {
        if (!valid()) return;
        console.error(error);
        analyses[active]?.state.setStatus(error instanceof Error ? error.message : String(error), true);
      } finally {
        busy = false;
        if (!closed) {
          syncToolbar();
          if (saveAfter && valid()) save();
        }
      }
    });
  }

  async function startSecond(valid: Current, saved?: WorkspaceSnapshot) {
    const second = mountSecond();
    try {
      await second.start(saved, valid);
      return second;
    } catch (error) {
      if (!closed) disposeAnalysis(analyses.pop()!);
      throw error;
    }
  }

  function addWorkspace() {
    queue(async valid => {
      if (analyses.length !== 1) return;
      stage.setAttribute('aria-busy', 'true');
      try {
        const second = await startSecond(valid);
        if (!valid()) return;
        active = 1;
        linked = false;
        syncToolbar();
        second.state.S.map.canvas.focus({ preventScroll: true });
      } finally {
        stage.removeAttribute('aria-busy');
      }
    });
  }

  try {
    await loadData(first.state);
    if (closed) return;
    const raw = location.hash.slice(1);
    const params = new URLSearchParams(raw);
    if (!params.has('view') && params.has('time')) {
      const normalized = new URLSearchParams();
      for (const key of ['data', 'cam']) {
        const value = params.get(key);
        if (value) normalized.set(key, value);
      }
      normalized.set('view', '1:' + raw);
      history.replaceState(history.state, '', '#' + normalized.toString());
    }
    const unbind = bindUrl(urlState, { part: 'hash' });
    if ((urlState.value.data ?? S.datasets[0].id) !== S.dataset.id && urlState.value.data !== named) {
      unbind();
      location.reload();
      return;
    }
    async function replay(valid: Current, initial = false) {
      const { compare, view, cam } = urlState.value;
      const primary = { view: view?.slice(2) ?? '', camera: cam };
      if (!compare && analyses.length === 2) disposeAnalysis(analyses.pop()!);
      if (!compare) active = 0;
      linked = compare?.linked ?? false;
      syncToolbar();
      if (initial) await first.start(primary, valid);
      else await analyses[0].restore(primary);
      if (!valid() || !compare) return;
      if (analyses.length === 2) await analyses[1].restore(compare.second);
      else await startSecond(valid, compare.second);
      if (valid()) active = compare.active;
    }

    const offUrl = urlState.onChange((next, previous, options) => {
      if (options.source !== 'url') return;
      navigation.invalidate();
      for (const analysis of analyses) analysis.cancelPending();
      if (next.data !== previous.data && (next.data ?? S.datasets[0].id) !== S.dataset.id) {
        location.reload();
        return;
      }
      if (ready) queue(replay, false);
    });
    events.signal.addEventListener('abort', () => { offUrl(); unbind(); });
    startup.setState('Preparing the map…', 'Running the first query and drawing the linked plots.');
    await navigation.open(replay, unchanged => {
      ready = true;
      syncToolbar();
      if (unchanged) save('replace');
      startup.dispose();
      main.inert = false;
    });
  } catch (error) {
    showStartupError(error, first.state);
  }
}

void main().catch(error => showStartupError(error));
