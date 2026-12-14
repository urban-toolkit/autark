// Container-scoped, slot-based layout shells and panels.
// Every primitive owns only its chrome, sizing, accessibility, and teardown — apps own all inner content.

/** Options of `drawer()`. */
export interface DrawerOptions {
  /** Panel heading text. */
  title: string;
  /** Viewport/container edge the drawer slides from (default: `'right'`). */
  side?: 'left' | 'right';
  /** Initial open state (default: `false`). */
  open?: boolean;
  /** Optional width in pixels (default: CSS `--autk-drawer-width`, 360px). */
  widthPx?: number;
  /** Explicit bottom clearance in pixels (e.g. above a map legend) without coupling to global IDs. */
  bottomClearancePx?: number;
  /** Called whenever open state changes (including Close button clicks). */
  onOpenChange?: (open: boolean) => void;
}

/**
 * Slide-in inspector drawer (`data-open="true" | "false"`) with a scrollable `body` slot.
 */
export function drawer(options: DrawerOptions) {
  const side = options.side ?? 'right';
  let open = options.open ?? false;

  const element = document.createElement('aside');
  element.className = 'autk-drawer';
  element.setAttribute('data-side', side);
  element.setAttribute('data-open', String(open));
  element.setAttribute('aria-label', options.title);
  if (options.widthPx !== undefined) element.style.setProperty('--autk-drawer-width', `${options.widthPx}px`);
  if (options.bottomClearancePx !== undefined) {
    element.style.setProperty('--autk-drawer-bottom-clearance', `${options.bottomClearancePx}px`);
  }

  const header = document.createElement('header');
  header.className = 'autk-drawer-header';

  const titleEl = document.createElement('h2');
  titleEl.className = 'autk-drawer-title';
  titleEl.textContent = options.title;

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'autk-drawer-close';
  closeButton.setAttribute('aria-label', `Close ${options.title}`);
  closeButton.textContent = '×';

  header.append(titleEl, closeButton);

  const body = document.createElement('div');
  body.className = 'autk-drawer-body';

  element.append(header, body);

  function setOpen(next: boolean) {
    if (open === next) return;
    open = next;
    element.setAttribute('data-open', String(open));
    options.onOpenChange?.(open);
  }

  const events = new AbortController();
  closeButton.addEventListener('click', () => setOpen(false), { signal: events.signal });

  return {
    element,
    header,
    body,
    closeButton,
    isOpen: () => open,
    setOpen,
    setTitle(title: string) {
      titleEl.textContent = title;
      element.setAttribute('aria-label', title);
    },
    setBottomClearance(px: number) {
      element.style.setProperty('--autk-drawer-bottom-clearance', `${px}px`);
    },
    dispose() {
      events.abort();
      element.remove();
    },
  };
}

/** Options of `floatingChrome()`. */
export interface FloatingChromeOptions {
  /** Optional brand pill rendered in the top-left slot. */
  brand?: { title: string; logoSrc?: string };
  /** Optional element mounted in the top-center toolbar slot. */
  toolbar?: HTMLElement;
  /** Optional element mounted directly beneath the top-center toolbar (e.g. `guideBar().element`). */
  guide?: HTMLElement;
  /** Optional element mounted in the bottom-center dock slot. */
  dock?: HTMLElement;
  /** Size to the full viewport (`100vw × 100dvh`) instead of the host container (default: `false`). */
  fullViewport?: boolean;
  /** Left offset in pixels for the top-left brand slot (default: `58`, aligned next to a 40px map menu). */
  brandOffsetLeftPx?: number;
}

/**
 * Map-first floating chrome shell sized to its host container by default (`fullViewport` opt-in).
 * Mount map canvases inside `stage` and auxiliary panels/banners inside `element`.
 */
export function floatingChrome(options: FloatingChromeOptions = {}) {
  const element = document.createElement('div');
  element.className = 'autk-chrome';
  if (options.fullViewport) element.setAttribute('data-full-viewport', 'true');
  if (options.brandOffsetLeftPx !== undefined) {
    element.style.setProperty('--autk-brand-offset-left', `${options.brandOffsetLeftPx}px`);
  }

  const stage = document.createElement('div');
  stage.className = 'autk-chrome-stage';

  const topLeft = document.createElement('div');
  topLeft.className = 'autk-chrome-top-left';

  if (options.brand) {
    const pill = document.createElement('header');
    pill.className = 'autk-brand-pill';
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
      pill.append(badge);
    }
    const heading = document.createElement('span');
    heading.className = 'autk-brand-title';
    heading.textContent = options.brand.title;
    pill.append(heading);
    topLeft.append(pill);
  }

  const topCenter = document.createElement('div');
  topCenter.className = 'autk-chrome-top-center';
  if (options.toolbar) topCenter.append(options.toolbar);
  if (options.guide) topCenter.append(options.guide);

  const bottomDock = document.createElement('div');
  bottomDock.className = 'autk-chrome-bottom-dock';
  if (options.dock) bottomDock.append(options.dock);

  element.append(stage, topLeft, topCenter, bottomDock);

  return {
    element,
    stage,
    topLeft,
    topCenter,
    bottomDock,
    dispose() {
      element.remove();
    },
  };
}

/** Options of `splitWorkspace()`. */
export interface SplitWorkspaceOptions {
  /** CSS `grid-template-columns` value (default: `minmax(0, 1.15fr) minmax(360px, 1fr)`). */
  columns?: string;
  /** Gap between columns in pixels (default: `12`). */
  gapPx?: number;
  /** Size to the full viewport (`100vw × 100dvh`) instead of the host container (default: `false`). */
  fullViewport?: boolean;
}

/**
 * Container-scoped two-column workspace with `mapColumn` and `monitorColumn` slots.
 */
export function splitWorkspace(options: SplitWorkspaceOptions = {}) {
  const element = document.createElement('div');
  element.className = 'autk-split-workspace';
  if (options.columns) element.style.setProperty('--autk-split-columns', options.columns);
  if (options.gapPx !== undefined) element.style.setProperty('--autk-workspace-gap', `${options.gapPx}px`);
  if (options.fullViewport) element.setAttribute('data-full-viewport', 'true');

  const mapColumn = document.createElement('section');
  mapColumn.className = 'autk-split-column';

  const monitorColumn = document.createElement('aside');
  monitorColumn.className = 'autk-split-column';

  element.append(mapColumn, monitorColumn);

  return {
    element,
    mapColumn,
    monitorColumn,
    dispose() {
      element.remove();
    },
  };
}

/** Options of `gridWorkspace()`. */
export interface GridWorkspaceOptions<Area extends string> {
  /**
   * Named grid areas, one row string per grid row (standard CSS `grid-template-areas` syntax).
   * Example: `['map scatter', 'map histogram']` creates `slots.map`, `slots.scatter`, and `slots.histogram`.
   */
  areas: readonly string[];
  /** CSS `grid-template-columns` track list (e.g. `'1.2fr 1fr'` or `['1.2fr', '1fr']`). */
  columns?: string | readonly string[];
  /** CSS `grid-template-rows` track list (e.g. `'1fr 1fr'` or `['1fr', '1fr']`). */
  rows?: string | readonly string[];
  /** Gap between grid cells in pixels (default: `12`). */
  gapPx?: number;
  /** Size to the full viewport (`100vw × 100dvh`) instead of the host container (default: `false`). */
  fullViewport?: boolean;
  /** Optional explicit list of slot names for TypeScript autocomplete. */
  slots?: readonly Area[];
}

/**
 * Declarative CSS Grid workspace with named, harmoniously stretched slots (`slots[name]`).
 * Every slot stretches to fill its grid area so cards align edge-to-edge without uneven bottom gaps.
 */
export function gridWorkspace<const Area extends string = string>(options: GridWorkspaceOptions<Area>) {
  const element = document.createElement('div');
  element.className = 'autk-grid-workspace';
  if (options.fullViewport) element.setAttribute('data-full-viewport', 'true');
  if (options.gapPx !== undefined) element.style.setProperty('--autk-workspace-gap', `${options.gapPx}px`);

  const cols = typeof options.columns === 'string' ? options.columns : options.columns?.join(' ');
  const rows = typeof options.rows === 'string' ? options.rows : options.rows?.join(' ');
  if (cols) element.style.setProperty('--autk-grid-columns', cols);
  if (rows) element.style.setProperty('--autk-grid-rows', rows);
  element.style.setProperty(
    'grid-template-areas',
    options.areas.map((row) => `"${row.trim()}"`).join(' '),
  );

  const names = new Set<string>(options.slots ?? []);
  for (const row of options.areas) {
    for (const token of row.trim().split(/\s+/)) {
      if (token && token !== '.') names.add(token);
    }
  }

  const slots = {} as Record<Area, HTMLDivElement>;
  for (const name of names) {
    const slot = document.createElement('div');
    slot.className = 'autk-grid-slot';
    slot.setAttribute('data-slot', name);
    slot.style.setProperty('grid-area', name);
    element.append(slot);
    slots[name as Area] = slot;
  }

  return {
    element,
    slots,
    dispose() {
      element.remove();
    },
  };
}

/** Options of `panelCard()`. */
export interface PanelCardOptions {
  title: string;
  /** Optional muted subtitle or live count placed beside the title on the left (e.g. `"22 selected"`). */
  subtitle?: string;
  /** Optional element placed on the right side of the card header. */
  toolbar?: HTMLElement;
  /** Remove inner body padding (ideal for full-bleed map canvases inside a card). */
  flush?: boolean;
}

/**
 * Solid-surface card for data-dense plots, maps, tables, or controls.
 */
export function panelCard(options: PanelCardOptions) {
  const element = document.createElement('section');
  element.className = 'autk-panel-card';

  const header = document.createElement('header');
  header.className = 'autk-panel-card-header';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'autk-panel-card-title-group';

  const titleEl = document.createElement('h2');
  titleEl.className = 'autk-panel-card-title';
  titleEl.textContent = options.title;

  const subtitleEl = document.createElement('span');
  subtitleEl.className = 'autk-panel-card-subtitle';
  subtitleEl.textContent = options.subtitle ?? '';
  subtitleEl.hidden = !options.subtitle;

  titleGroup.append(titleEl, subtitleEl);
  header.append(titleGroup);
  if (options.toolbar) header.append(options.toolbar);

  const body = document.createElement('div');
  body.className = 'autk-panel-card-body';
  if (options.flush) body.setAttribute('data-flush', 'true');

  element.append(header, body);

  return {
    element,
    header,
    body,
    setTitle(title: string) {
      titleEl.textContent = title;
    },
    setSubtitle(subtitle: string) {
      subtitleEl.textContent = subtitle;
      subtitleEl.hidden = !subtitle;
    },
    dispose() {
      element.remove();
    },
  };
}

/** One metric tile in `kpiGrid()`. */
export interface KpiTile {
  label: string;
  value: string;
  tone?: 'gain' | 'loss';
}

/**
 * Responsive grid of `tabular-nums` KPI tiles with optional semantic `gain` / `loss` tones.
 */
export function kpiGrid() {
  const element = document.createElement('div');
  element.className = 'autk-kpi-grid';
  element.hidden = true;

  return {
    element,
    render(tiles: readonly KpiTile[]) {
      element.replaceChildren();
      if (!tiles.length) {
        element.hidden = true;
        return;
      }
      element.hidden = false;
      for (const tile of tiles) {
        const card = document.createElement('div');
        card.className = 'autk-kpi-tile';
        if (tile.tone) card.setAttribute('data-tone', tile.tone);

        const labelEl = document.createElement('span');
        labelEl.className = 'autk-kpi-label';
        labelEl.textContent = tile.label;

        const valueEl = document.createElement('strong');
        valueEl.className = 'autk-kpi-value';
        valueEl.textContent = tile.value;

        card.append(labelEl, valueEl);
        element.append(card);
      }
    },
    clear() {
      element.replaceChildren();
      element.hidden = true;
    },
    dispose() {
      element.remove();
    },
  };
}
