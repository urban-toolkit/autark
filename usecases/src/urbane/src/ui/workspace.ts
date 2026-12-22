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
    neighborhoods: omitDefault(choice(['auto', '1', '0'], 'auto')),
    roads: flag(),
    analysis: omitDefault(choice<'view' | 'sky'>(['view', 'sky'], 'view')),
    cam: cameraParam(),
  });
  return view;
}

/** Keep the selected tab while the proposal editor temporarily takes over the inspector. */
export function setupInspector(view: View, canDismiss: () => boolean, guideText: (mobile: boolean) => string) {
  const chrome = setupMapControls();
  let drawingFootprint = false;
  const unbindUrl = bindUrl(view, { part: 'hash' });
  const exploreInspector = query('exploreInspector');
  const workspace = query('workspace');
  const host = query('app');
  const panel = query('inspectorContent');
  const shell = query('inspectorDrawer');
  const header = panel.querySelector('header')!;
  const trigger = query<HTMLButtonElement>('toggleInspectorBtn');
  const closeButton = query<HTMLButtonElement>('closeInspectorBtn');
  const display = host.querySelector<HTMLElement>('.display-card')!;
  const legend = query('legendPanel');
  const setLegendMode = responsiveLegend(legend);
  let mobile = false;
  const guide = query('mapGuideText');
  const cancelTool = query('cancelTool');
  function updateGuide() {
    const message = guideText(mobile);
    if (guide.textContent !== message) guide.textContent = message;
  }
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
    sizeKey: 'urbane.inspector.desktop',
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
      background: { minSize: 72 },
      inspector: {
        sizeKey: 'urbane.inspector.mobile',
        initiallyCollapsed: view.value.inspector !== 'open',
        onCollapsedChange: (closed) => setOpen(!closed),
      },
    },
    escape: canDismiss,
    onModeChange(mode, regions) {
      setLegendMode(mode);
      mobile = mode === 'mobile';
      if (mobile) cancelTool.dataset.size = 'compact';
      else delete cancelTool.dataset.size;
      updateGuide();
      trigger.hidden = header.hidden = closeButton.hidden = mobile;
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
      updateGuide();
      if (mobile && drawing !== drawingFootprint) {
        if (drawing) layout.collapse('inspector');
        else if (showProposal) layout.expand('inspector');
      }
      drawingFootprint = drawing;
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
      delete cancelTool.dataset.size;
      setLegendMode('desktop');
      mobile = false;
      trigger.hidden = header.hidden = closeButton.hidden = false;
      drawer.dispose();
      chrome.dispose();
    },
  };
}

/** Keep mapping tools available while making room for the map and the active analysis. */
function setupMapControls() {
  const host = query('app');
  const steps = host.querySelector<HTMLElement>('.workflow-steps')!;
  const dock = host.querySelector<HTMLElement>('.display-card')!;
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
    // Landscape phones can fit the full step controls and still need a separate title row.
    const parent = width <= mobileWidth ? titleSlot : host;
    if (brand.parentElement !== parent) parent.prepend(brand);
  });
  const offToolbar = bindOverflow(dock, {
    label: 'Map options',
    items: [
      { element: query('exploreTools'), priority: 3 },
      { element: query('impactViews'), priority: 3 },
      { element: query('mapLayers') },
    ],
  });
  return {
    dispose() {
      offToolbar();
      offSize();
      offSteps();
      offViews();
      host.removeAttribute('data-compact-header');
      if (brand.parentElement !== host) host.prepend(brand);
      releasePage();
    },
  };
}
