import { bindCompactSelection, bindDrawer, bindGrid, bindOverflow, bindResponsive, bindTabs, bindWorkspace } from '@urban-toolkit/autk-ui/dom';
import { bindUrl, choice, choices, custom, flag, omitDefault } from '@urban-toolkit/autk-ui';
import { cameraParam } from '../../../shared/camera-param';
import { responsiveLegend } from '../../../shared/ui';
import { SCORE_FIELD } from '../config';

const mobileWidth = 960;

export type RunAction = (action: () => void | Promise<void>, lock?: boolean) => Promise<void>;
export type View = ReturnType<typeof createView>;

export function query<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** Store display choices in the URL. Draft designs and uploaded files stay in this session. */
export function createView() {
  const view = choices({
    inspector: omitDefault(choice(['auto', 'open', 'closed'], 'auto')),
    tab: omitDefault(choice(['tablePanel', 'axisMenu', 'csvMenu'], 'tablePanel')),
    thematic: omitDefault(
      custom<string>(
        (raw) => raw || SCORE_FIELD,
        (v) => v,
      ),
    ),
    basemap: omitDefault(choice(['1', '0'], '1')),
    roads: flag(),
    analysis: omitDefault(choice<'view' | 'sky'>(['view', 'sky'], 'view')),
    cam: cameraParam(),
  });
  return view;
}

/** Keep the selected tab while the proposal editor temporarily takes over the inspector. */
export function setupInspector(view: View, canDismiss: () => boolean) {
  const chrome = setupMapControls();
  const unbindUrl = bindUrl(view, { part: 'hash' });
  const exploreInspector = query('exploreInspector');
  const workspace = query('workspace');
  const host = query('app');
  const panel = query('inspectorContent');
  const shell = query('inspectorDrawer');
  const trigger = query<HTMLButtonElement>('toggleInspectorBtn');
  const closeButton = query<HTMLButtonElement>('closeInspectorBtn');
  const divider = host.querySelector<HTMLElement>('.mode-bar .autk-bar-sep')!;
  const display = host.querySelector<HTMLElement>('.display-card')!;
  const legend = query('legendPanel');
  const setLegendMode = responsiveLegend(legend);
  let mobile = false;
  const isOpen = () => view.value.inspector === 'open' || (view.value.inspector === 'auto' && !mobile);
  function setOpen(open: boolean) {
    if (open !== isOpen()) view.set('inspector', open ? 'open' : 'closed', { history: 'push' });
  }
  const drawer = bindDrawer({
    element: shell,
    trigger,
    closeButton,
    open: isOpen(),
    escape: canDismiss,
    resizable: true,
    onOpenChange: (open) => { if (!mobile) setOpen(open); },
  });

  const layout = bindWorkspace(workspace, {
    panels: {
      map: { content: host, desktop: 'background' },
      controls: { content: display, desktop: 'bottom', mobile: 'pinned' },
      legend: { content: legend, desktop: 'bottom', mobile: 'pinned' },
      analysis: { content: panel, desktop: 'right', mobile: 'inspector' },
    },
    desktop: {
      right: { behavior: 'overlay', mount: shell },
      bottom: { behavior: 'overlay', mount: host },
    },
    mobile: {
      below: mobileWidth + 1,
      inspector: {
        initiallyCollapsed: view.value.inspector !== 'open',
        onCollapsedChange: (closed) => setOpen(!closed),
      },
    },
    escape: canDismiss,
    onModeChange(mode, regions) {
      setLegendMode(mode);
      mobile = mode === 'mobile';
      trigger.hidden = closeButton.hidden = divider.hidden = mobile;
      drawer.setOpen(!mobile && isOpen());
      if (mobile && isOpen()) regions.inspector?.expand();
      else if (mobile) regions.inspector?.collapse();
    },
  });
  const buttonIds = { tablePanel: 'tableTab', axisMenu: 'activeTab', csvMenu: 'csvTab' };
  const unbindTabs = bindTabs(view, 'tab', {
    tablist: query('inspectorTabs'),
    label: 'Inspector views',
    history: 'push',
    tab: (key) => ({ button: query<HTMLButtonElement>(buttonIds[key]), panel: query(key) }),
  });
  const off = view.onChange((next, previous) => {
    if (next.inspector === previous.inspector) return;
    if (!mobile) drawer.setOpen(isOpen());
    else if (isOpen()) layout.expand('inspector');
    else layout.collapse('inspector');
  });
  return {
    refresh(showProposal: boolean, drawing: boolean) {
      chrome.setDrawing(drawing);
      exploreInspector.hidden = showProposal;
      query('legendSlot').hidden = showProposal;
      query('impactLegend').hidden = !showProposal;
      legend.hidden = !showProposal && view.value.thematic === 'none';
    },
    dispose() {
      off();
      unbindUrl();
      unbindTabs();
      layout.dispose();
      setLegendMode('desktop');
      mobile = false;
      trigger.hidden = closeButton.hidden = divider.hidden = false;
      drawer.dispose();
      chrome.dispose();
    },
  };
}

/** Keep mapping tools available while making room for the map and the active analysis. */
function setupMapControls() {
  const host = query('app');
  const guide = query('mapGuide');
  const help = query('toggleGuide');
  const steps = host.querySelector<HTMLElement>('.workflow-steps')!;
  const dock = host.querySelector<HTMLElement>('.display-card')!;
  const events = new AbortController();
  const { signal } = events;
  let compact = false,
    drawing = false,
    showHelp = false;
  function sync() {
    guide.hidden = compact && !drawing && !showHelp;
    help.hidden = !compact || drawing;
    help.setAttribute('aria-controls', guide.id);
    help.setAttribute('aria-expanded', String(!guide.hidden));
  }
  help.addEventListener(
    'click',
    () => {
      showHelp = !showHelp;
      sync();
    },
    { signal },
  );
  host.setAttribute('data-compact-header', '');
  const offSteps = bindCompactSelection(steps, { label: 'Analysis step', below: 801, container: host });
  const offViews = bindCompactSelection(query('impactViews'), { label: 'Scenario view', below: 801, container: host });
  const workspace = query('workspace');
  const brand = host.querySelector<HTMLElement>('.brand-pill')!;
  const titleSlot = query('titleSlot');
  const releasePage = bindGrid(workspace.parentElement!, {
    areas: ['title', 'map'],
    rows: ['auto', '1fr'],
    regions: { title: titleSlot, map: workspace },
    gapPx: 0,
  });
  const offSize = bindResponsive(workspace, ({ width }) => {
    compact = width <= mobileWidth;
    // Landscape phones can fit the full step controls and still need a separate title row.
    const parent = compact ? titleSlot : host;
    if (brand.parentElement !== parent) parent.prepend(brand);
    sync();
  });
  const offToolbar = bindOverflow(dock, {
    label: 'Map options',
    items: [
      { element: query('exploreTools'), priority: 3 },
      { element: query('impactViews'), priority: 3 },
      { element: help, priority: 1 },
      { element: query('mapLayers') },
    ],
  });
  return {
    setDrawing(value: boolean) {
      drawing = value;
      sync();
    },
    dispose() {
      events.abort();
      offToolbar();
      offSize();
      offSteps();
      offViews();
      host.removeAttribute('data-compact-header');
      guide.hidden = false;
      help.hidden = true;
      if (brand.parentElement !== host) host.prepend(brand);
      releasePage();
    },
  };
}
