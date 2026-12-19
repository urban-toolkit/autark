import { tabs } from '@urban-toolkit/autk-ui/dom';
import { bindUrl, choice, choices, custom, flag, omitDefault } from '@urban-toolkit/autk-ui';
import { cameraParam } from '../../../shared/camera-param';
import { SCORE_FIELD } from '../config';

export type RunAction = (action: () => void | Promise<void>, lock?: boolean) => Promise<void>;
export type View = ReturnType<typeof createView>;

export function query<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

/** Store display choices in the URL. Draft designs and uploaded files stay in this session. */
export function createView() {
  const view = choices({
    inspector: omitDefault(choice(['open', 'closed'], 'open')),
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
  bindUrl(view, { part: 'hash' });

  return view;
}

/** Keep the selected tab while the proposal editor temporarily takes over the inspector. */
export function setupInspector(view: View) {
  const exploreInspector = query('exploreInspector');
  const inspectorDrawer = query('inspectorDrawer');
  const toggleInspectorBtn = query<HTMLButtonElement>('toggleInspectorBtn');
  const closeInspectorBtn = query<HTMLButtonElement>('closeInspectorBtn');
  const syncFloatingPanels = () => {
    const inspectorOpen = view.value.inspector === 'open';
    inspectorDrawer.dataset.open = String(inspectorOpen);
    inspectorDrawer.setAttribute('aria-hidden', String(!inspectorOpen));
    toggleInspectorBtn.setAttribute('aria-pressed', String(inspectorOpen));
  };
  toggleInspectorBtn.addEventListener('click', () => {
    view.set('inspector', view.value.inspector === 'open' ? 'closed' : 'open', { history: 'push' });
  });
  closeInspectorBtn.addEventListener('click', () => {
    view.set('inspector', 'closed', { history: 'push' });
  });
  const dataPanel = query('dataPanel');
  const labels = { tablePanel: 'Table', axisMenu: 'Indicators', csvMenu: 'Import CSV' };
  const controls = tabs(view, 'tab', {
    label: 'Inspector views',
    text: (key) => labels[key],
    history: 'push',
  });
  controls.tablist.classList.add('drawer-tabs');
  dataPanel.prepend(controls.tablist);

  // Keep the original controls and Plot host alive when moving them into the managed panels.
  const buttonIds = { tablePanel: 'tableTab', axisMenu: 'activeTab', csvMenu: 'csvTab' };
  for (const [index, key] of view.fields.tab.options.entries()) {
    const placeholder = query(key);
    const panel = controls.panels[key];
    // Preserve the app's stable element IDs for styling and accessible references.
    const button = controls.tablist.children[index];
    button.id = buttonIds[key];
    button.setAttribute('aria-controls', key);
    panel.id = key;
    panel.setAttribute('aria-labelledby', button.id);
    panel.classList.add(...placeholder.classList);
    panel.append(...Array.from(placeholder.childNodes));
    placeholder.replaceWith(panel);
  }
  view.onChange((next, previous) => {
    if (next.inspector !== previous.inspector) syncFloatingPanels();
  });
  return function refreshInspector(showProposal: boolean) {
    exploreInspector.hidden = showProposal;
    dataPanel.hidden = showProposal;
    syncFloatingPanels();
  };
}
