import { bindResize } from '../interaction/resize';
import type { LayoutChild } from './composition';
import type { RegionTrack } from './grid-tracks';

export interface GridRegionSettings {
  /** Optional visible heading for an interactive region. */
  title?: string;
  label?: string;
  resizable?: boolean;
  /** Use the content's natural size until explicitly resized. */
  fitContent?: boolean;
  collapsible?: boolean;
  initiallyCollapsed?: boolean;
  /** Preferred limits in pixels, including the controls. */
  initialSize?: number;
  /** Restore a snap fraction across container sizes. */
  initialSnap?: number;
  minSize?: number;
  maxSize?: number;
  /** Increasing fractions of the space shared with flexible tracks. */
  snapPoints?: readonly number[];
}

export interface GridRegionOptions extends GridRegionSettings {
  content: LayoutChild;
  /** Called when an action or template switch changes the visible collapse state. */
  onCollapsedChange?: (collapsed: boolean) => void;
  /** Called for user and programmatic resizing. Passive reflow does not emit changes. */
  onSizeChange?: (pixels: number, snap?: number) => void;
  /** User requested a return to natural sizing. */
  onSizeReset?: () => void;
}

export type GridRegion = LayoutChild | GridRegionOptions;

export interface GridRegionController {
  isCollapsed(): boolean;
  collapse(): void;
  expand(): void;
  toggle(): void;
  getSize(): number;
  setSize(pixels: number): void;
  /** Restore a preference without emitting an edit, even while collapsed. Omit the size to fit content. */
  restoreSize(pixels?: number): void;
}

// Some DOM elements (including templates) also have a native content property.
export function isRegionOptions(region: GridRegion): region is GridRegionOptions {
  return !('nodeType' in region) && !('element' in region) && 'content' in region;
}

let regionId = 0;

/** The handle and heading share the area without moving or wrapping the caller's content. */
export function bindGridRegion(
  host: HTMLElement,
  name: string,
  node: HTMLElement,
  options: GridRegionOptions,
  arrange: () => void,
) {
  const doc = host.ownerDocument;
  const rail = doc.createElement('div');
  rail.className = 'autk-grid-rail';
  rail.style.gridArea = name;
  const handle = doc.createElement('div');
  handle.className = 'autk-resize-handle';
  const header = doc.createElement('div');
  header.className = 'autk-panel-header';
  const heading = doc.createElement('h2');
  heading.className = 'autk-panel-title';
  const toggle = doc.createElement('button');
  toggle.type = 'button';
  toggle.className = 'autk-grid-toggle';
  const previous = ['id', 'data-autk-grid-edge', 'data-autk-collapsed', 'data-autk-grid-title'].map(
    (attr) => [attr, node.getAttribute(attr)] as const,
  );
  node.id ||= 'autk-grid-region-' + ++regionId;
  handle.setAttribute('aria-controls', node.id);
  toggle.setAttribute('aria-controls', node.id);
  // Keep the region's heading and toggle before its content in reading and keyboard order.
  host.insertBefore(rail, node.parentElement === host ? node : null);

  let current: RegionTrack | undefined;
  let resize: ReturnType<typeof bindResize> | undefined;
  let label = name;

  function reflect() {
    const collapsed = current!.state.isCollapsed();
    rail.toggleAttribute('data-collapsed', collapsed);
    node.toggleAttribute('data-autk-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', (collapsed ? 'Expand ' : 'Collapse ') + label);
    toggle.title = toggle.getAttribute('aria-label')!;
    toggle.textContent = collapsed ? label : '';
  }

  function setCollapsed(next: boolean) {
    if (!current?.settings.collapsible || next === current.state.isCollapsed()) return;
    if (next && (node.contains(doc.activeElement) || handle === doc.activeElement)) toggle.focus();
    current.state.setCollapsed(next);
    reflect();
    arrange();
    options.onCollapsedChange?.(next);
  }

  const controller: GridRegionController = {
    isCollapsed: () => current?.state.isCollapsed() ?? false,
    collapse: () => setCollapsed(true),
    expand: () => setCollapsed(false),
    toggle: () => setCollapsed(!controller.isCollapsed()),
    getSize: () => current?.range.value ?? 0,
    restoreSize(pixels) {
      if (!current) return;
      current.state.restore(pixels);
      arrange();
    },
    setSize(pixels) {
      if (!Number.isFinite(pixels) || pixels < 0) throw new RangeError('Expected a nonnegative pixel size');
      if (!current?.settings.resizable || current.state.isCollapsed()) return;
      const before = current.range.value;
      current.state.resize(pixels, current.range);
      arrange();
      if (current.range.value !== before) options.onSizeChange?.(current.range.value, current.state.snap());
    },
  };
  function reset() {
    if (!current?.settings.fitContent) return;
    controller.restoreSize();
    options.onSizeReset?.();
  }
  handle.addEventListener('dblclick', reset);
  handle.addEventListener('keydown', event => {
    if (event.key === 'Enter' && current?.settings.fitContent && !current.settings.snapPoints?.length) {
      event.preventDefault();
      reset();
    }
  });
  toggle.onclick = controller.toggle;
  return {
    controller,
    sync: () => resize?.sync(),
    apply(track: RegionTrack | undefined) {
      const focused = doc.activeElement;
      const restoreFocus = focused === handle || focused === toggle || node.contains(focused);
      resize?.dispose();
      resize = undefined;
      current = track;
      rail.hidden = !track;
      node.removeAttribute('data-autk-grid-edge');
      node.removeAttribute('data-autk-grid-title');
      node.removeAttribute('data-autk-collapsed');
      if (!track) return;
      const { settings, edge } = track;
      label = settings.label || settings.title || name;
      rail.dataset.edge = handle.dataset.edge = edge;
      handle.title = settings.fitContent ? 'Double-click to fit content' : '';
      rail.toggleAttribute('data-titled', !!settings.title);
      rail.toggleAttribute('data-resizable', !!settings.resizable);
      if (settings.resizable || !settings.title) node.dataset.autkGridEdge = edge;
      node.toggleAttribute('data-autk-grid-title', !!settings.title);
      rail.replaceChildren();
      if (settings.resizable) rail.append(handle);
      if (settings.title) {
        heading.textContent = settings.title;
        header.replaceChildren(heading);
        rail.append(header);
      }
      if (settings.collapsible) (settings.title ? header : rail).append(toggle);
      reflect();
      if (settings.resizable) {
        resize = bindResize(handle, {
          label: 'Resize ' + label,
          edge,
          bounds: () => ({ ...track.state.bounds(track.range), value: track.range.value }),
          onResize: controller.setSize,
        });
      }
      if (restoreFocus) {
        if (track.state.isCollapsed()) toggle.focus();
        else if (focused === handle) handle.focus();
        else if (focused === toggle) toggle.focus();
      }
    },
    dispose() {
      resize?.dispose();
      current = undefined;
      toggle.onclick = null;
      rail.remove();
      for (const [attr, value] of previous) {
        if (value === null) node.removeAttribute(attr);
        else node.setAttribute(attr, value);
      }
    },
  };
}
