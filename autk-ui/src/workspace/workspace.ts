import { reserveOptions } from '../layout/label-width';
import { bar } from '../layout/workspace';
import { node, type LayoutChild } from '../layout/composition';
import { bindResponsive } from '../layout/responsive';
import {
  arrangement,
  type WorkspaceMode,
  type WorkspaceOptions,
  type WorkspacePlacement,
  type WorkspaceState,
} from './arrangement';
import { present } from './presentation';
import { contentSizes } from '../interaction/content-sizing';

export type {
  DesktopPlacement,
  MobilePlacement,
  WorkspaceMode,
  WorkspaceOptions,
  WorkspacePanel,
  WorkspacePlacement,
  WorkspaceRegion,
  WorkspaceState,
  WorkspaceArrangement,
} from './arrangement';

/** Bind existing application content. Panel lifetimes remain with their creator. */
export function bindWorkspace(host: HTMLElement, options: WorkspaceOptions) {
  const doc = host.ownerDocument;
  const policy = arrangement(options);
  const sizes = contentSizes(options.mobile?.inspector);
  let state: WorkspaceState = { desktop: policy.initial('desktop'), mobile: policy.initial('mobile') };
  const panels = new Map<string, HTMLElement>();
  const menus = new Map<string, HTMLSelectElement>();
  const release: (() => void)[] = [];
  let mode: WorkspaceMode;
  let current: ReturnType<typeof present>;
  let disposed = false;
  const hadGrid = host.classList.contains('autk-grid-layout');
  host.classList.add('autk-grid-layout', 'autk-workspace');
  for (const [id, panel] of Object.entries(options.panels)) {
    const content = node(panel.content);
    const marker = doc.createComment('workspace ' + id);
    content.before(marker);
    release.push(() => {
      if (marker.parentNode) marker.replaceWith(content);
      else content.remove();
    });
    if (
      !(panel.movable ?? options.customizable) ||
      (policy.destinations(id, 'desktop').length < 2 && policy.destinations(id, 'mobile').length < 2)
    ) {
      panels.set(id, content);
      continue;
    }
    const shell = doc.createElement('section');
    shell.className = 'autk-workspace-panel';
    const heading = doc.createElement('header');
    heading.className = 'autk-panel-header';
    const label = doc.createElement('strong');
    label.textContent = panel.label ?? id;
    const select = doc.createElement('select');
    select.className = 'autk-select';
    select.setAttribute('aria-label', 'Move ' + label.textContent);
    select.onchange = () => move(id, select.value as WorkspacePlacement);
    heading.append(label, select);
    shell.append(heading, content);
    menus.set(id, select);
    panels.set(id, shell);
    release.push(() => {
      select.onchange = null;
      shell.remove();
    });
  }

  function render(next: WorkspaceMode) {
    const focused = doc.activeElement as HTMLElement | null;
    const changed = mode !== next;
    current?.dispose();
    mode = next;
    for (const [id, menu] of menus) {
      const places = policy.destinations(id, mode);
      menu.replaceChildren(
        ...places.map((place) => {
          const option = doc.createElement('option');
          option.value = place;
          option.textContent = place[0].toUpperCase() + place.slice(1);
          return option;
        }),
      );
      reserveOptions(menu);
      menu.value = state[mode].panels[id];
      menu.parentElement!.hidden = places.length === 1;
    }
    current = present(host, mode, options, state[mode], panels, sizes);
    if (changed) options.onModeChange?.(mode, current.controllers);
    if (focused && focused !== doc.body && focused.isConnected && doc.activeElement !== focused)
      focused.focus({ preventScroll: true });
  }
  function move(id: string, place: WorkspacePlacement) {
    if (!policy.destinations(id, mode).includes(place)) throw new RangeError('Unsupported destination for ' + id);
    if (state[mode].panels[id] === place) return;
    state[mode].panels[id] = place;
    render(mode);
    current.controllers[place]?.expand();
    if (doc.activeElement === doc.body) menus.get(id)?.focus({ preventScroll: true });
  }
  const stop = bindResponsive(host, ({ width }) => {
    const next = width < (options.mobile?.below ?? 961) ? 'mobile' : 'desktop';
    if (mode !== next) render(next);
  });
  if (!host.isConnected) render('desktop');
  return {
    element: host,
    get mode() {
      return mode;
    },
    get regions() {
      return current.controllers;
    },
    move,
    /** Stable handle for a panel's current region, even across layout changes. */
    controller(id: string) {
      if (!panels.has(id)) throw new RangeError('Unknown panel ' + id);
      const active = () => current.controllers[state[mode].panels[id]];
      return {
        isCollapsed: () => active()?.isCollapsed() ?? false,
        collapse: () => active()?.collapse(),
        expand: () => active()?.expand(),
        toggle: () => active()?.toggle(),
        getSize: () => active()?.getSize() ?? 0,
        setSize: (size: number) => active()?.setSize(size),
        restoreSize: (size?: number) => active()?.restoreSize(size),
      };
    },
    collapse(place: WorkspacePlacement) {
      current.controllers[place]?.collapse();
    },
    expand(place: WorkspacePlacement) {
      current.controllers[place]?.expand();
    },
    getState: (): WorkspaceState => structuredClone(state),
    restore(value: WorkspaceState) {
      policy.validate('desktop', value.desktop);
      policy.validate('mobile', value.mobile);
      state = structuredClone(value);
      render(mode);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      current.dispose();
      release.reverse().forEach((fn) => fn());
      host.classList.remove('autk-workspace');
      if (!hadGrid) host.classList.remove('autk-grid-layout');
    },
  };
}

/** Construct a workspace with an optional full-width title outside its resizable regions. */
export function workspaceLayout({ title, ...options }: WorkspaceOptions & { title?: string | LayoutChild }) {
  const element = document.createElement('div');
  element.className = 'autk-ui-root autk-workspace-page';
  const body = document.createElement('div');
  if (title) element.append(typeof title === 'string' ? bar({ brand: { title } }).element : node(title));
  element.append(body);
  const binding = bindWorkspace(body, options);
  const release = binding.dispose;
  return Object.assign(binding, {
    element,
    dispose() {
      release();
      element.remove();
    },
  });
}
