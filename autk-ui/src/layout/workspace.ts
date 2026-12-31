import { isRegionOptions, type GridRegion } from './grid-region';
import { node, type LayoutChild } from './composition';
import { bindGrid, sizePanel, validateSize, type GridOptions, type PanelSizing } from './responsive';

// Container-scoped, slot-based layouts and reusable panels.
// Layouts own only spatial positioning of slots; panels work inside any layout slot or standalone.

// ─── Layouts ────────────────────────────────────────────────────────────────

/** Named edge/corner slots exposed by `floatingLayout()`. */
export interface FloatingSlots {
  readonly left: HTMLDivElement;
  readonly right: HTMLDivElement;
  readonly banner: HTMLDivElement;
  readonly topLeft: HTMLDivElement;
  readonly topCenter: HTMLDivElement;
  readonly topRight: HTMLDivElement;
  readonly bottomLeft: HTMLDivElement;
  readonly bottomCenter: HTMLDivElement;
  readonly bottomRight: HTMLDivElement;
}

/** Options of `floatingLayout()`. */
export interface FloatingLayoutOptions {
  stage?: LayoutChild;
  regions?: Partial<Record<keyof FloatingSlots, LayoutChild>>;
  /** Reserve separate tracks for visible controls, leaving the stage full size. */
  avoidOverlap?: boolean;
  /** Keep short brand and navigation groups on one line in compact hosts. */
  compactHeader?: boolean | 'center';
  gapPx?: number;
  /** Size to the full viewport (`100vw × 100dvh`) instead of the host container (default: `false`). */
  fullViewport?: boolean;
  /** Explicit left offset in pixels for `slots.topLeft` (auto-detects `12px`, or `58px` when a map menu icon is present in `stage`). */
  topLeftOffsetPx?: number;
  /** Bottom offset in pixels for `slots.bottomRight` (default: `12`, e.g. `112` above a map legend). */
  bottomRightOffsetPx?: number;
}

/**
 * Full-bleed stage layout (typically a 2D/3D map) with edge/corner slots (`slots.*`)
 * for mounting `bar()`, `panel({ floating: true })`, `guideBar()`, `drawer()`, etc.
 * Container-scoped by default (`fullViewport` opt-in).
 */
export function floatingLayout(options: FloatingLayoutOptions = {}) {
  const element = document.createElement('div');
  element.className = 'autk-floating-layout';
  if (options.fullViewport) element.setAttribute('data-full-viewport', 'true');
  if (options.topLeftOffsetPx !== undefined) {
    element.style.setProperty('--autk-top-left-offset', `${options.topLeftOffsetPx}px`);
  }
  if (options.bottomRightOffsetPx !== undefined) {
    element.style.setProperty('--autk-bottom-right-offset', `${options.bottomRightOffsetPx}px`);
  }

  validateSize(options.gapPx);
  if (options.gapPx !== undefined) element.style.setProperty('--autk-layout-gap', options.gapPx + 'px');
  if (options.compactHeader)
    element.setAttribute('data-compact-header', options.compactHeader === 'center' ? 'center' : '');
  if (options.avoidOverlap || options.compactHeader) element.setAttribute('data-avoid-overlap', 'true');
  const stage = document.createElement('div');
  if (options.stage) stage.append(node(options.stage));
  stage.className = 'autk-floating-stage';

  const makeSlot = (name: string) => {
    const slot = document.createElement('div');
    slot.className = `autk-floating-slot autk-slot-${name}`;
    slot.setAttribute('data-slot', name);
    return slot;
  };

  const slots: FloatingSlots = {
    left: makeSlot('left'),
    right: makeSlot('right'),
    banner: makeSlot('banner'),
    topLeft: makeSlot('top-left'),
    topCenter: makeSlot('top-center'),
    topRight: makeSlot('top-right'),
    bottomLeft: makeSlot('bottom-left'),
    bottomCenter: makeSlot('bottom-center'),
    bottomRight: makeSlot('bottom-right'),
  };

  element.append(stage);
  for (const key of Object.keys(slots) as (keyof FloatingSlots)[]) {
    const child = options.regions?.[key];
    if (child) slots[key].append(node(child));
    slots[key].setAttribute('data-autk-region', key);
    element.append(slots[key]);
  }

  return {
    element,
    stage,
    slots,
    setBottomRightOffset(px: number) {
      element.style.setProperty('--autk-bottom-right-offset', `${px}px`);
    },
    dispose() {
      element.remove();
    },
  };
}

/** Position controls over a full-bleed visualization with independent edge slots. */
export function overlay({ content, ...regions }: { content: LayoutChild } & Partial<Record<keyof FloatingSlots, LayoutChild>>) {
  return floatingLayout({ stage: content, regions, avoidOverlap: true });
}

/** Options of `gridLayout()`. */
export interface GridLayoutOptions<Area extends string> extends GridOptions {
  /** Size to the full viewport (`100vw × 100dvh`) instead of the host container (default: `false`). */
  fullViewport?: boolean;
  /** Optional explicit list of slot names for TypeScript autocomplete. */
  slots?: readonly Area[];
  /** Mount content in named slots, optionally enabling interactive resizing or collapse. */
  regions?: Record<string, GridRegion>;
  /** Compact title or brand bar over the top-left of the named primary pane. */
  brand?: { area: Area; element: HTMLElement };
}

/**
 * Declarative CSS Grid layout with named, harmoniously stretched slots (`slots[name]`).
 * Covers both simple 2-column splits (`areas: ['map panel']`) and multi-row/column dashboards.
 */
export function gridLayout<const Area extends string = string>(options: GridLayoutOptions<Area>) {
  const element = document.createElement('div');
  element.className = 'autk-grid-layout';
  if (options.fullViewport) element.setAttribute('data-full-viewport', 'true');
  const names = new Set<string>(options.slots ?? []);
  for (const row of options.areas) {
    for (const token of row.trim().split(/\s+/)) {
      if (token && token !== '.') names.add(token);
    }
  }

  const slots = Object.create(null) as Record<Area, HTMLDivElement>;
  for (const name of names) {
    const slot = document.createElement('div');
    slot.className = 'autk-grid-slot';
    slot.setAttribute('data-slot', name);
    element.append(slot);
    slots[name as Area] = slot;
  }

  const regions: Record<string, GridRegion> = Object.assign(Object.create(null), slots);
  for (const [name, region] of Object.entries(options.regions ?? {})) {
    const slot = slots[name as Area];
    if (!slot) throw new RangeError('Unknown grid area ' + name);
    if (isRegionOptions(region)) regions[name] = { ...region, content: slot };
  }
  const unbind = bindGrid(element, { ...options, regions });
  for (const [name, region] of Object.entries(options.regions ?? {})) {
    slots[name as Area].append(node(isRegionOptions(region) ? region.content : region));
  }
  if (options.brand) {
    const host = Object.hasOwn(slots, options.brand.area) ? slots[options.brand.area] : undefined;
    if (!host) throw new RangeError('The grid brand requires a named slot.');
    host.setAttribute('data-autk-grid-branded', '');
    const brand = document.createElement('div');
    brand.className = 'autk-grid-brand';
    brand.append(options.brand.element);
    host.append(brand);
  }

  return {
    element,
    slots,
    regions: unbind.regions,
    dispose() {
      unbind();
      element.remove();
    },
  };
}

// ─── Panels ─────────────────────────────────────────────────────────────────

/** Options of `panel()`. */
export interface PanelOptions extends PanelSizing {
  /** Optional heading text. When omitted along with `subtitle` and `toolbar`, no header is rendered. */
  title?: string;
  /** Optional muted subtitle or live count placed beside the title on the left (e.g. `"22 selected"`). */
  subtitle?: string;
  /** Optional element placed on the right side of the panel header. */
  toolbar?: HTMLElement;
  /** Text or an existing control or layout below the scrolling body. */
  footer?: string | LayoutChild;
  /** Remove inner body padding (ideal for full-bleed map canvases or plots). */
  flush?: boolean;
  /** Use the natural body height, shrinking to fit the available space. */
  fitContent?: boolean;
  /** Use floating elevation (ideal when mounted in a `floatingLayout` slot). */
  floating?: boolean;
}

/**
 * Reusable panel container with optional header (`title`, `subtitle`, `toolbar`), a `body` and an optional `footer`.
 * Works inside `gridLayout()` slots, `floatingLayout()` corner slots (`floating: true`), or standalone.
 */
export function panel(options: PanelOptions = {}) {
  const element = document.createElement('section');
  element.className = 'autk-panel';
  if (options.floating) element.setAttribute('data-floating', 'true');
  if (options.fitContent) element.setAttribute('data-fit-content', 'true');

  const hasHeader = Boolean(options.title || options.subtitle || options.toolbar);
  let header: HTMLElement | null = null;
  let titleEl: HTMLHeadingElement | null = null;
  let subtitleEl: HTMLSpanElement | null = null;

  if (hasHeader) {
    header = document.createElement('header');
    header.className = 'autk-panel-header';

    const titleGroup = document.createElement('div');
    titleGroup.className = 'autk-panel-title-group';

    titleEl = document.createElement('h2');
    titleEl.className = 'autk-panel-title';
    titleEl.textContent = options.title ?? '';
    titleEl.hidden = !options.title;

    subtitleEl = document.createElement('span');
    subtitleEl.className = 'autk-panel-subtitle';
    subtitleEl.textContent = options.subtitle ?? '';
    subtitleEl.hidden = !options.subtitle;

    titleGroup.append(titleEl, subtitleEl);
    header.append(titleGroup);
    if (options.toolbar) header.append(options.toolbar);
    element.append(header);
  }

  const body = document.createElement('div');
  body.className = 'autk-panel-body';
  sizePanel(element, body, options);
  if (options.flush) body.setAttribute('data-flush', 'true');

  element.append(body);

  let footer: HTMLElement | null = null;
  if (options.footer !== undefined) {
    footer = document.createElement('footer');
    footer.className = 'autk-panel-footer';
    footer.append(typeof options.footer === 'string' ? options.footer : node(options.footer));
    element.append(footer);
  }

  return {
    element,
    header,
    body,
    footer,
    setTitle(title: string) {
      if (titleEl) {
        titleEl.textContent = title;
        titleEl.hidden = !title;
      }
    },
    setSubtitle(subtitle: string) {
      if (subtitleEl) {
        subtitleEl.textContent = subtitle;
        subtitleEl.hidden = !subtitle;
      }
    },
    dispose() {
      element.remove();
    },
  };
}

/** Options of `bar()`. */
export interface BarOptions {
  /** Optional brand identity (icon badge + title) rendered at the start of the bar. */
  brand?: { title: string; logoSrc?: string };
  /** Optional initial child elements to place inside the bar. */
  items?: readonly HTMLElement[];
  /** Accessible label for the bar container. */
  ariaLabel?: string;
}

/**
 * App bar that fills a grid cell or stays compact in a floating slot.
 * Works in any `floatingLayout()` slot (`topLeft`, `topCenter`, `bottomCenter`), in a `gridLayout()`, or standalone.
 */
export function bar(options: BarOptions = {}) {
  const element = document.createElement('div');
  element.className = 'autk-bar';
  if (options.ariaLabel) {
    element.setAttribute('role', 'toolbar');
    element.setAttribute('aria-label', options.ariaLabel);
  }

  if (options.brand) {
    element.setAttribute('data-brand', 'true');
    if (options.brand.logoSrc) {
      const badge = document.createElement('span');
      badge.className = 'autk-brand-badge';
      badge.setAttribute('aria-hidden', 'true');
      const img = document.createElement('img');
      img.src = options.brand.logoSrc;
      img.alt = '';
      img.width = 22;
      img.height = 22;
      badge.append(img);
      element.append(badge);
    }
    const heading = document.createElement('span');
    heading.className = 'autk-brand-title';
    heading.textContent = options.brand.title;
    element.append(heading);
  }

  if (options.items?.length) {
    element.append(...options.items);
  }

  return {
    element,
    append(...nodes: (Node | string)[]) {
      element.append(...nodes);
    },
    addSeparator() {
      const sep = document.createElement('span');
      sep.className = 'autk-bar-sep';
      sep.setAttribute('aria-hidden', 'true');
      element.append(sep);
      return sep;
    },
    dispose() {
      element.remove();
    },
  };
}
