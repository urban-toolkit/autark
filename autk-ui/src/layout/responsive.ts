import {
  bindGridRegion,
  isRegionOptions,
  type GridRegion,
  type GridRegionSettings,
  type GridRegionController,
} from './grid-region';

import { arrangeAxis, regionTracks } from './grid-tracks';

export interface GridTemplate {
  /** One string per row. Use a dot for empty cells. */
  areas: readonly string[];
  columns?: string | readonly string[];
  rows?: string | readonly string[];
  /** Optional stops per resizable area as fractions of the space shared with flexible tracks. */
  snapPoints?: Readonly<Record<string, readonly number[]>>;
}

export interface GridOptions extends GridTemplate {
  gapPx?: number;
  /** First matching rule wins. Dimensions are the host's client size in pixels. */
  responsive?: readonly (GridTemplate & {
    below?: number;
    heightBelow?: number;
    name?: string;
    /** Override the presentation of existing regions for this template. */
    regions?: Readonly<Record<string, GridRegionSettings>>;
  })[];
}

export interface PanelSizing {
  minHeight?: number;
  maxHeight?: number;
  overflow?: 'auto' | 'hidden' | 'scroll' | 'visible';
}

export function validateSize(value: number | undefined) {
  if (value !== undefined && (!Number.isFinite(value) || value < 0))
    throw new RangeError('Expected a nonnegative pixel size');
}

export function sizePanel(element: HTMLElement, body: HTMLElement, options: PanelSizing) {
  const { minHeight, maxHeight, overflow } = options;
  validateSize(minHeight);
  validateSize(maxHeight);
  if (minHeight !== undefined && maxHeight !== undefined && minHeight > maxHeight)
    throw new RangeError('Invalid height range');
  if (minHeight !== undefined) element.style.minHeight = minHeight + 'px';
  if (maxHeight !== undefined) element.style.maxHeight = maxHeight + 'px';
  if (overflow) body.style.overflow = overflow;
}

/** Measure a mounted host on attachment and coalesce size changes into one update per frame.
 * Optionally observe children that affect the available space.
 */
export function bindResponsive(
  element: HTMLElement,
  update: (size: { width: number; height: number }) => void,
  children: readonly HTMLElement[] = [],
) {
  const apply = () => {
    if (element.isConnected) update({ width: element.clientWidth, height: element.clientHeight });
  };
  apply();
  let frame: number | undefined;
  const observer = new ResizeObserver(() => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      frame = undefined;
      apply();
    });
  });
  observer.observe(element);
  for (const child of children) observer.observe(child);
  return () => {
    observer.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
  };
}

export function collapse(element: HTMLElement, below?: number) {
  validateSize(below);
  if (below === undefined) return () => {};
  const update = () => {
    const value = String(element.clientWidth < below);
    if (element.getAttribute('data-stacked') !== value) element.setAttribute('data-stacked', value);
  };
  return bindResponsive(element, update);
}

const track = (value: GridTemplate['rows']) => (typeof value === 'string' ? value : (value?.join(' ') ?? ''));

function template(options: GridTemplate, settings: Map<string, GridRegionSettings>) {
  const cells = options.areas.map((row) => row.trim().split(/\s+/));
  if (!cells.length || cells.some((row) => row.length !== cells[0].length))
    throw new RangeError('Expected equally sized grid rows');
  const names = new Set(cells.flat().filter((name) => !/^\.+$/.test(name)));
  for (const name of names) {
    if (!/^[\w-]+$/.test(name)) throw new RangeError('Invalid grid area ' + name);
    const occupied = cells.map((row) => row.map((n, i) => (n === name ? i : -1)).filter((i) => i >= 0));
    const first = occupied.findIndex((row) => row.length);
    const last = occupied.length - 1 - [...occupied].reverse().findIndex((row) => row.length);
    const start = occupied[first][0],
      end = occupied[first].at(-1)!;
    if (
      occupied
        .slice(first, last + 1)
        .some((row) => row.length !== end - start + 1 || row[0] !== start || row.at(-1) !== end)
    ) {
      throw new RangeError('Expected a rectangular area for ' + name);
    }
  }
  return {
    names,
    ...regionTracks(options, cells, settings),
    width: cells[0].length,
    height: cells.length,
    areas: options.areas.map((row) => '"' + row.trim() + '"').join(' '),
    columns: track(options.columns),
    rows: track(options.rows),
  };
}

/** Apply a responsive grid to mounted children without changing their identity or DOM order. */
export function bindGrid(element: HTMLElement, options: GridOptions & { regions: Record<string, GridRegion> }) {
  validateSize(options.gapPx);
  const settings = new Map<string, GridRegionSettings>();
  for (const [name, region] of Object.entries(options.regions)) {
    if (isRegionOptions(region)) settings.set(name, region);
  }
  const base = template(options, settings);
  for (const name of settings.keys()) {
    if (!base.names.has(name)) throw new RangeError('Unknown grid area ' + name);
  }
  const variants = (options.responsive ?? []).map((rule) => {
    validateSize(rule.below);
    validateSize(rule.heightBelow);
    const local = new Map(settings);
    for (const [name, overrides] of Object.entries(rule.regions ?? {})) {
      if (!Object.hasOwn(options.regions, name)) throw new RangeError('Unknown grid area ' + name);
      local.set(name, { ...settings.get(name), ...overrides });
    }
    const layout = template(rule, local);
    for (const name of layout.names) if (!base.names.has(name)) throw new RangeError('Unknown grid area ' + name);
    return { ...layout, name: rule.name, below: rule.below, heightBelow: rule.heightBelow };
  });
  const controllers: Record<string, GridRegionController> = Object.create(null);
  const regions = Object.entries(options.regions).map(([name, region]) => {
    const child = isRegionOptions(region) ? region.content : region;
    const node = 'element' in child ? child.element : child;
    const control = [base, ...variants].some((layout) => layout.controls.has(name))
      ? bindGridRegion(element, name, node, isRegionOptions(region) ? region : { content: child }, arrange)
      : undefined;
    if (control) controllers[name] = control.controller;
    return {
      name,
      node,
      control,
      area: node.style.getPropertyValue('grid-area'),
      omitted: node.getAttribute('data-autk-omitted'),
    };
  });
  const properties = ['--autk-grid-columns', '--autk-grid-rows', 'grid-template-areas', 'row-gap', 'column-gap', 'display'];
  const initial = properties.map((key) => element.style.getPropertyValue(key));
  const previous = element.getAttribute('data-autk-grid-variant');
  let released = false;
  let measured = false;
  let active: ReturnType<typeof template> | undefined;
  function arrange() {
    if (released || !active || !element.isConnected || !element.clientWidth || !element.clientHeight) return;
    measured = true;
    for (const axis of active.axes) arrangeAxis(element, axis);
    for (const { control } of regions) control?.sync();
  }
  function apply() {
    const variant = variants.find(
      (rule) =>
        (rule.below === undefined || element.clientWidth < rule.below) &&
        (rule.heightBelow === undefined || element.clientHeight < rule.heightBelow),
    );
    const next = variant ?? base;
    if (active === next) {
      arrange();
      return;
    }
    const previous = measured ? active : undefined;
    element.style.setProperty('display', 'grid');
    active = next;

    element.style.setProperty('--autk-grid-columns', next.columns || 'repeat(' + next.width + ', minmax(0, 1fr))');
    element.style.setProperty('--autk-grid-rows', next.rows || 'repeat(' + next.height + ', minmax(0, 1fr))');
    element.style.setProperty('grid-template-areas', next.areas);
    if (options.gapPx !== undefined) element.style.setProperty('gap', options.gapPx + 'px');
    element.setAttribute('data-autk-grid-variant', variant?.name ?? (variant ? 'compact' : 'default'));
    for (const { name, node } of regions) {
      node.style.setProperty('grid-area', name);
      if (variants.length) node.toggleAttribute('data-autk-omitted', !next.names.has(name));
    }
    for (const { name, control } of regions) control?.apply(next.controls.get(name));
    arrange();
    if (previous) {
      for (const [name, track] of next.controls) {
        const last = previous.controls.get(name);
        const region = options.regions[name];
        if (last && last.state.isCollapsed() !== track.state.isCollapsed() && isRegionOptions(region))
          region.onCollapsedChange?.(track.state.isCollapsed());
      }
    }
  }
  apply();
  // Intrinsic tracks (for example, a wrapping header) can change while the host stays the same size.
  // A pointer change can resize the CSS control tokens without resizing the grid.
  const interactive = Object.keys(controllers).length > 0;
  const pointer = interactive ? element.ownerDocument.defaultView?.matchMedia('(pointer: coarse)') : undefined;
  pointer?.addEventListener('change', arrange);
  const observed = interactive
    ? regions.filter(({ control }) => !control).map(({ node }) => node)
    : [];
  const stop = variants.length || base.controls.size ? bindResponsive(element, apply, observed) : undefined;
  // An interactive track has a pixel allocation. Its outer box cannot signal that a
  // tab changed or a disclosure opened inside it. Recheck the intrinsic tracks on demand.
  let frame: number | undefined;
  let content: MutationObserver | undefined;
  for (const { name, node } of regions) {
    if (![base, ...variants].some(layout => layout.controls.get(name)?.settings.fitContent)) continue;
    content ??= new MutationObserver(() => {
      frame ??= requestAnimationFrame(() => {
        frame = undefined;
        arrange();
      });
    });
    content.observe(node, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['hidden', 'open', 'class', 'style'],
    });
  }
  function dispose() {
    if (released) return;
    released = true;
    stop?.();
    pointer?.removeEventListener('change', arrange);
    content?.disconnect();
    if (frame !== undefined) cancelAnimationFrame(frame);
    for (const { control } of regions) control?.dispose();
    properties.forEach((key, i) => element.style.setProperty(key, initial[i]));
    if (previous == null) element.removeAttribute('data-autk-grid-variant');
    else element.setAttribute('data-autk-grid-variant', previous);
    for (const { node, area, omitted } of regions) {
      node.style.setProperty('grid-area', area);
      if (omitted == null) node.removeAttribute('data-autk-omitted');
      else node.setAttribute('data-autk-omitted', omitted);
    }
  }
  return Object.assign(dispose, { regions: controllers });
}

/** Resolve a component's containing layout after it is mounted, including detached factories. */
export function observeContainer(
  element: HTMLElement,
  container: HTMLElement | undefined,
  update: (size: { width: number; height: number }) => void,
) {
  if (container) return bindResponsive(container, update);
  let stop: (() => void) | undefined;
  const mount = () => {
    if (!element.isConnected || !element.parentElement) return;
    pending.disconnect();
    stop = bindResponsive(
      element.parentElement.matches('.autk-floating-slot')
        ? element.parentElement.parentElement!
        : element.parentElement,
      update,
    );
  };
  const pending = new MutationObserver(mount);
  pending.observe(element.ownerDocument.documentElement, { childList: true, subtree: true });
  mount();
  return () => {
    pending.disconnect();
    stop?.();
  };
}
