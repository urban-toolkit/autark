import { sizePanel, type PanelSizing } from '../layout/responsive';
import { type AnchorOptions } from '../interaction/position';
import { bindOverlay } from '../interaction/overlay';
import { bindDrawer, type DrawerBindingOptions } from '../interaction/drawer';
import type { ContentSizing } from '../interaction/content-sizing';

import { bindModal, bindPopover, type ModalBindingOptions, type PopoverBindingOptions } from '../interaction/overlays';

/** Options of `drawer()`. */
export interface DrawerOptions
  extends
    PanelSizing,
    ContentSizing,
    Pick<DrawerBindingOptions, 'trigger' | 'escape' | 'adaptive' | 'resizable' | 'fitContent' | 'onSizeChange' | 'onResize'> {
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

  const element = document.createElement('aside');
  element.className = 'autk-drawer';
  element.setAttribute('data-side', side);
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
  sizePanel(element, body, options);

  element.append(header, body);

  const binding = bindDrawer({ ...options, element, closeButton });
  return {
    element,
    header,
    body,
    closeButton,
    isOpen: binding.isOpen,
    setOpen: binding.setOpen,
    fitContent: binding.fitContent,
    restoreSize: binding.restoreSize,
    setTitle(title: string) {
      titleEl.textContent = title;
      element.setAttribute('aria-label', title);
    },
    setBottomClearance(px: number) {
      element.style.setProperty('--autk-drawer-bottom-clearance', `${px}px`);
    },
    dispose() {
      binding.dispose();
      element.remove();
    },
  };
}

let modalCounter = 0;

export interface ModalOptions extends ModalBindingOptions {
  title: string;
  subtitle?: string;
  widthPx?: number;
}

export function modal(options: ModalOptions) {
  const titleId = 'autk-modal-title-' + ++modalCounter;
  const element = document.createElement('div');
  element.className = 'autk-modal-backdrop';

  const dialog = document.createElement('div');
  dialog.className = 'autk-modal';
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

  const binding = bindModal(element, { ...options, dialog, closeButton });
  return {
    element,
    dialog,
    header,
    body,
    footer,
    closeButton,
    ...binding,
    setTitle(title: string) {
      titleEl.textContent = title;
      closeButton.setAttribute('aria-label', 'Close ' + title);
    },
    dispose() {
      binding.dispose();
      element.remove();
    },
  };
}

export interface PopoverOptions extends PopoverBindingOptions {
  title?: string;
  widthPx?: number;
}

export function popover(options: PopoverOptions) {
  const element = document.createElement('div');
  element.className = 'autk-popover';
  element.setAttribute('role', 'dialog');
  const id = `autk-popover-${++modalCounter}`;
  element.setAttribute('id', id);
  element.setAttribute('aria-label', options.title ?? options.anchor.textContent?.trim() ?? 'Options');
  element.setAttribute('tabindex', '-1');
  if (options.widthPx !== undefined) element.style.setProperty('--autk-popover-width', `${options.widthPx}px`);

  let header: HTMLElement | null = null;
  if (options.title) {
    header = document.createElement('header');
    header.className = 'autk-popover-header';
    const titleEl = document.createElement('h2');
    titleEl.className = 'autk-popover-title';
    titleEl.textContent = options.title;
    header.append(titleEl);
    element.append(header);
  }

  const body = document.createElement('div');
  body.className = 'autk-popover-body';
  element.append(body);

  const binding = bindPopover(element, options);
  return {
    element,
    header,
    body,
    ...binding,
    dispose() {
      binding.dispose();
      element.remove();
    },
  };
}

/** Mount a noninteractive hint beside the trigger. The trigger keeps its accessible name. */
export function tooltip(options: AnchorOptions & { anchor: HTMLElement; text: string }) {
  const { anchor } = options;
  const element = document.createElement('div');
  element.id = 'autk-tip-' + ++modalCounter;
  element.className = 'autk-tooltip';
  element.textContent = options.text;
  element.setAttribute('role', 'tooltip');
  element.hidden = true;
  const description = anchor.getAttribute('aria-describedby');
  anchor.setAttribute('aria-describedby', [description, element.id].filter(Boolean).join(' '));
  const events = new AbortController();
  const { signal } = events;
  const binding = bindOverlay({
    placement: 'top-start',
    ...options,
    element,
    topLayer: true,
    focus: { initial: false, restore: false },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  function show() {
    clearTimeout(timer);
    if (!element.isConnected) anchor.after(element);
    binding.open();
  }
  const leave = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!anchor.matches(':focus, :hover') && !element.matches(':hover')) binding.close();
    }, 120);
  };
  anchor.addEventListener('focus', show, { signal });
  anchor.addEventListener('blur', leave, { signal });
  anchor.addEventListener('pointerenter', show, { signal });
  anchor.addEventListener('pointerleave', leave, { signal });
  element.addEventListener('pointerenter', show, { signal });
  element.addEventListener('pointerleave', leave, { signal });
  return {
    element,
    dispose() {
      events.abort();
      clearTimeout(timer);
      binding.dispose();
      element.remove();
      const remaining = anchor
        .getAttribute('aria-describedby')
        ?.split(' ')
        .filter((id) => id !== element.id)
        .join(' ');
      if (remaining) anchor.setAttribute('aria-describedby', remaining);
      else anchor.removeAttribute('aria-describedby');
    },
  };
}
