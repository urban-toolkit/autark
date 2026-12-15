// Container-scoped, slot-based layouts and reusable panels.
// Layouts own only spatial positioning of slots; panels work inside any layout slot or standalone.

// ─── Layouts ────────────────────────────────────────────────────────────────

/** Named edge/corner slots exposed by `floatingLayout()`. */
export interface FloatingSlots {
  readonly topLeft: HTMLDivElement;
  readonly topCenter: HTMLDivElement;
  readonly topRight: HTMLDivElement;
  readonly bottomLeft: HTMLDivElement;
  readonly bottomCenter: HTMLDivElement;
  readonly bottomRight: HTMLDivElement;
}

/** Options of `floatingLayout()`. */
export interface FloatingLayoutOptions {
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

  const stage = document.createElement('div');
  stage.className = 'autk-floating-stage';

  const makeSlot = (name: string) => {
    const slot = document.createElement('div');
    slot.className = `autk-floating-slot autk-slot-${name}`;
    slot.setAttribute('data-slot', name);
    return slot;
  };

  const slots: FloatingSlots = {
    topLeft: makeSlot('top-left'),
    topCenter: makeSlot('top-center'),
    topRight: makeSlot('top-right'),
    bottomLeft: makeSlot('bottom-left'),
    bottomCenter: makeSlot('bottom-center'),
    bottomRight: makeSlot('bottom-right'),
  };

  element.append(
    stage,
    slots.topLeft,
    slots.topCenter,
    slots.topRight,
    slots.bottomLeft,
    slots.bottomCenter,
    slots.bottomRight,
  );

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

/** Options of `gridLayout()`. */
export interface GridLayoutOptions<Area extends string> {
  /**
   * Named grid areas, one row string per grid row (standard CSS `grid-template-areas` syntax).
   * Example: `['map scatter', 'map histogram']` creates `slots.map`, `slots.scatter`, and `slots.histogram`.
   */
  areas: readonly string[];
  /** CSS `grid-template-columns` track list (e.g. `'1.15fr 0.85fr'` or `['1.15fr', '0.85fr']`). */
  columns?: string | readonly string[];
  /** CSS `grid-template-rows` track list (e.g. `'1fr 1fr'` or `['1fr', '1fr']`). */
  rows?: string | readonly string[];
  /** Gap between grid cells in pixels (default: `12`). */
  gapPx?: number;
  /** Size to the full viewport (`100vw × 100dvh`) instead of the host container (default: `false`). */
  fullViewport?: boolean;
  /** Optional explicit list of slot names for TypeScript autocomplete. */
  slots?: readonly Area[];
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
  if (options.gapPx !== undefined) element.style.setProperty('--autk-layout-gap', `${options.gapPx}px`);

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
    dispose() {
      element.remove();
    },
  };
}

// ─── Panels ─────────────────────────────────────────────────────────────────

/** Options of `panel()`. */
export interface PanelOptions {
  /** Optional heading text. When omitted along with `subtitle` and `toolbar`, no header is rendered. */
  title?: string;
  /** Optional muted subtitle or live count placed beside the title on the left (e.g. `"22 selected"`). */
  subtitle?: string;
  /** Optional element placed on the right side of the panel header. */
  toolbar?: HTMLElement;
  /** Remove inner body padding (ideal for full-bleed map canvases or plots). */
  flush?: boolean;
  /** Use frosted-glass floating elevation (ideal when mounted in a `floatingLayout` slot). */
  floating?: boolean;
}

/**
 * Reusable panel container with optional header (`title`, `subtitle`, `toolbar`) and `body`.
 * Works inside `gridLayout()` slots, `floatingLayout()` corner slots (`floating: true`), or standalone.
 */
export function panel(options: PanelOptions = {}) {
  const element = document.createElement('section');
  element.className = 'autk-panel';
  if (options.floating) element.setAttribute('data-floating', 'true');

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
  if (options.flush) body.setAttribute('data-flush', 'true');

  element.append(body);

  return {
    element,
    header,
    body,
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
 * Compact horizontal frosted-glass bar/pill for brand identity, mode switchers, or inline docks.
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
  element.setAttribute('aria-hidden', String(!open));
  element.inert = !open;
  let previouslyFocused: HTMLElement | null = null;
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
    element.setAttribute('aria-hidden', String(!open));
    element.inert = !open;
    if (open) {
      const active = document.activeElement as HTMLElement | null;
      previouslyFocused = active && typeof active.focus === 'function' ? active : null;
    } else if (previouslyFocused && previouslyFocused.isConnected && element.contains(document.activeElement)) {
      previouslyFocused.focus();
      previouslyFocused = null;
    }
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

let modalCounter = 0;
const openModals: HTMLElement[] = [];
const isTopModal = (element: HTMLElement) => openModals.at(-1) === element;
function unregisterModal(element: HTMLElement): void {
  const index = openModals.indexOf(element);
  if (index >= 0) openModals.splice(index, 1);
}

/** Options of `modal()`. */
export interface ModalOptions {
  /** Dialog heading text. */
  title: string;
  /** Optional muted subtitle below or beside the title. */
  subtitle?: string;
  /** Initial open state (default: `false`). */
  open?: boolean;
  /** Max dialog width in pixels (default: `440`). */
  widthPx?: number;
  /** Close when clicking the dimmed backdrop (default: `true`). */
  closeOnBackdrop?: boolean;
  /** Close when pressing Escape (default: `true`). */
  closeOnEscape?: boolean;
  /** Called whenever open state changes. */
  onOpenChange?: (open: boolean) => void;
}

/**
 * Accessible modal dialog (`role="dialog"`, `aria-modal="true"`) with backdrop, Escape handling,
 * focus restoration, and `body` / `footer` slots. Container-scoped to its positioned host element.
 */
export function modal(options: ModalOptions) {
  let open = false;
  const closeOnBackdrop = options.closeOnBackdrop ?? true;
  const closeOnEscape = options.closeOnEscape ?? true;
  const titleId = `autk-modal-title-${++modalCounter}`;
  let previouslyFocused: HTMLElement | null = null;

  const element = document.createElement('div');
  element.className = 'autk-modal-backdrop';
  element.hidden = !open;

  const dialog = document.createElement('div');
  dialog.className = 'autk-modal';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', titleId);
  if (options.widthPx !== undefined) dialog.style.setProperty('--autk-modal-width', `${options.widthPx}px`);

  const header = document.createElement('header');
  header.className = 'autk-modal-header';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'autk-panel-title-group';

  const titleEl = document.createElement('h2');
  titleEl.id = titleId;
  titleEl.className = 'autk-panel-title';
  titleEl.textContent = options.title;

  const subtitleEl = document.createElement('span');
  subtitleEl.className = 'autk-panel-subtitle';
  subtitleEl.textContent = options.subtitle ?? '';
  subtitleEl.hidden = !options.subtitle;

  titleGroup.append(titleEl, subtitleEl);

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'autk-modal-close';
  closeButton.setAttribute('aria-label', `Close ${options.title}`);
  closeButton.textContent = '×';

  header.append(titleGroup, closeButton);

  const body = document.createElement('div');
  body.className = 'autk-modal-body';

  const footer = document.createElement('footer');
  footer.className = 'autk-modal-footer';

  dialog.append(header, body, footer);
  element.append(dialog);

  function setOpen(next: boolean, notify = true) {
    if (open === next) return;
    open = next;
    element.hidden = !open;
    if (open) {
      const active = document.activeElement as HTMLElement | null;
      previouslyFocused = active && typeof active.focus === 'function' ? active : null;
      openModals.push(element);
      if (element.isConnected) closeButton.focus();
      else queueMicrotask(() => { if (open && isTopModal(element)) closeButton.focus(); });
    } else {
      const wasTop = isTopModal(element);
      unregisterModal(element);
      if (wasTop && previouslyFocused?.isConnected) previouslyFocused.focus();
      previouslyFocused = null;
    }
    if (notify) options.onOpenChange?.(open);
  }

  const events = new AbortController();
  closeButton.addEventListener('click', () => setOpen(false), { signal: events.signal });
  if (closeOnBackdrop) {
    element.addEventListener(
      'click',
      (event) => {
        if (event.target === element) setOpen(false);
      },
      { signal: events.signal },
    );
  }
  const FOCUSABLE_SELECTOR =
    'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function getFocusableElements(): HTMLElement[] {
    if (typeof dialog.querySelectorAll !== 'function') return [closeButton];
    return Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (el) => !el.hidden && !(el as HTMLElement & { inert?: boolean }).inert && !el.closest?.('[hidden], [inert]'),
    );
  }

  document.addEventListener(
    'keydown',
    (event) => {
      if (!open || !isTopModal(element)) return;
      if (closeOnEscape && event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = getFocusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        closeButton.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (event.shiftKey) {
        if (!active || active === first || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (!active || active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    },
    { signal: events.signal },
  );

  if (options.open) setOpen(true, false);

  return {
    element,
    dialog,
    header,
    body,
    footer,
    closeButton,
    isOpen: () => open,
    setOpen,
    setTitle(title: string) {
      titleEl.textContent = title;
      closeButton.setAttribute('aria-label', `Close ${title}`);
    },
    dispose() {
      setOpen(false, false);
      events.abort();
      element.remove();
    },
  };
}

/** Placement of `popover()` relative to its anchor element. */
export type PopoverPlacement = 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';

/** Options of `popover()`. */
export interface PopoverOptions {
  /** Trigger element the popover is anchored to. */
  anchor: HTMLElement;
  /** Optional header title inside the popover. */
  title?: string;
  /** Preferred side and alignment relative to `anchor` (default: `'bottom-end'`). */
  placement?: PopoverPlacement;
  /** Initial open state (default: `false`). */
  open?: boolean;
  /** Popover width in pixels (default: `280`). */
  widthPx?: number;
  /** Gap in pixels between anchor and popover (default: `8`). */
  offsetPx?: number;
  /** Close on outside pointer click (default: `true`). */
  closeOnOutsideClick?: boolean;
  /** Close when pressing Escape (default: `true`). */
  closeOnEscape?: boolean;
  /** Called whenever open state changes. */
  onOpenChange?: (open: boolean) => void;
}

/**
 * Anchored frosted-glass popover positioned relative to a trigger element.
 * Manages `aria-expanded` on the anchor, outside-click dismissal, and Escape closing.
 */
export function popover(options: PopoverOptions) {
  let open = options.open ?? false;
  const placement = options.placement ?? 'bottom-end';
  const offsetPx = options.offsetPx ?? 8;
  const closeOnOutsideClick = options.closeOnOutsideClick ?? true;
  const closeOnEscape = options.closeOnEscape ?? true;

  const element = document.createElement('div');
  element.className = 'autk-popover';
  element.setAttribute('role', 'dialog');
  const id = `autk-popover-${++modalCounter}`;
  element.setAttribute('id', id);
  element.setAttribute('aria-label', options.title ?? options.anchor.textContent?.trim() ?? 'Options');
  element.setAttribute('tabindex', '-1');
  element.hidden = !open;
  if (options.widthPx !== undefined) element.style.setProperty('--autk-popover-width', `${options.widthPx}px`);

  let header: HTMLElement | null = null;
  if (options.title) {
    header = document.createElement('header');
    header.className = 'autk-popover-header';
    const titleEl = document.createElement('h3');
    titleEl.className = 'autk-popover-title';
    titleEl.textContent = options.title;
    header.append(titleEl);
    element.append(header);
  }

  const body = document.createElement('div');
  body.className = 'autk-popover-body';
  element.append(body);

  options.anchor.setAttribute('aria-haspopup', 'dialog');
  options.anchor.setAttribute('aria-controls', id);
  options.anchor.setAttribute('aria-expanded', String(open));

  function reposition() {
    if (!open || !element.isConnected || !options.anchor.isConnected) return;
    const host = (element.offsetParent as HTMLElement | null) ?? document.documentElement;
    const hostRect = host.getBoundingClientRect();
    const anchorRect = options.anchor.getBoundingClientRect();
    const popWidth = element.offsetWidth || options.widthPx || 280;
    const popHeight = element.offsetHeight || 0;

    const isTop = placement.startsWith('top');
    const isEnd = placement.endsWith('end');

    const rawTop = isTop
      ? anchorRect.top - hostRect.top - popHeight - offsetPx
      : anchorRect.bottom - hostRect.top + offsetPx;
    const rawLeft = isEnd
      ? anchorRect.right - hostRect.left - popWidth
      : anchorRect.left - hostRect.left;

    const maxLeft = Math.max(8, hostRect.width - popWidth - 8);
    element.style.top = `${Math.max(8, Math.round(rawTop))}px`;
    element.style.left = `${Math.max(8, Math.min(maxLeft, Math.round(rawLeft)))}px`;
  }

  function setOpen(next: boolean) {
    if (open === next) return;
    open = next;
    element.hidden = !open;
    options.anchor.setAttribute('aria-expanded', String(open));
    if (open) {
      reposition();
      if (element.isConnected) element.focus();
    } else if (element.contains(document.activeElement)) {
      options.anchor.focus();
    }
    options.onOpenChange?.(open);
  }

  const events = new AbortController();
  if (closeOnOutsideClick) {
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (!open) return;
        const target = event.target as Node | null;
        if (target && (element.contains(target) || options.anchor.contains(target))) return;
        setOpen(false);
      },
      { signal: events.signal },
    );
  }
  if (closeOnEscape) {
    document.addEventListener(
      'keydown',
      (event) => {
        if (open && event.key === 'Escape') {
          event.stopPropagation();
          setOpen(false);
          options.anchor.focus();
        }
      },
      { signal: events.signal },
    );
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', reposition, { signal: events.signal });
  }

  if (open) queueMicrotask(() => {
    if (!open || !element.isConnected) return;
    reposition();
    element.focus();
  });

  return {
    element,
    header,
    body,
    isOpen: () => open,
    setOpen,
    toggle() {
      setOpen(!open);
    },
    reposition,
    dispose() {
      events.abort();
      options.anchor.removeAttribute('aria-expanded');
      options.anchor.removeAttribute('aria-haspopup');
      options.anchor.removeAttribute('aria-controls');
      element.remove();
    },
  };
}

// ─── Data Summary ───────────────────────────────────────────────────────────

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
