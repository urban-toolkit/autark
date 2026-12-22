import { bindOverlay } from './overlay';
import type { AnchorOptions } from './position';

interface OpenOptions {
  open?: boolean;
  closeOnEscape?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export interface ModalBindingOptions extends OpenOptions {
  closeOnBackdrop?: boolean;
}

/** Bind a backdrop containing a labeled dialog. The caller owns the markup. */
export function bindModal(
  element: HTMLElement,
  options: ModalBindingOptions & {
    dialog: HTMLElement;
    closeButton: HTMLButtonElement;
  },
) {
  const { dialog, closeButton } = options;
  const events = new AbortController();
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  const binding = bindOverlay({
    element,
    modal: true,
    open: options.open,
    onOpenChange: options.onOpenChange,
    focus: { container: dialog, initial: closeButton },
    dismiss: { escape: options.closeOnEscape, outside: false },
  });
  closeButton.addEventListener('click', binding.close, { signal: events.signal });
  if (options.closeOnBackdrop !== false) {
    element.addEventListener(
      'click',
      (event) => {
        if (event.target === element) binding.close();
      },
      { signal: events.signal },
    );
  }
  return {
    ...binding,
    dispose() {
      events.abort();
      binding.dispose();
    },
  };
}

export interface PopoverBindingOptions extends OpenOptions, AnchorOptions {
  anchor: HTMLElement;
  closeOnOutsideClick?: boolean;
  /** Opt in to automatic triggering. Existing callers can keep calling toggle(). */
  toggleOnClick?: boolean;
  /** Render above clipping ancestors in browsers supporting the Popover API. */
  topLayer?: boolean;
}

let nextId = 0;

/** Attach positioning, dismissal, focus return and trigger semantics to a menu or dialog. */
export function bindPopover(element: HTMLElement, options: PopoverBindingOptions) {
  const { anchor } = options;
  const events = new AbortController();
  const attrs = ['aria-expanded', 'aria-controls', 'aria-haspopup'];
  const previous = attrs.map((name) => anchor.getAttribute(name));
  const id = element.getAttribute('id') || 'autk-popup-' + ++nextId;
  element.setAttribute('id', id);
  element.hidden = true;
  anchor.setAttribute('aria-haspopup', element.getAttribute('role') ?? 'dialog');
  anchor.setAttribute('aria-controls', id);
  anchor.setAttribute('aria-expanded', 'false');
  const binding = bindOverlay({
    ...options,
    element,
    dismiss: { escape: options.closeOnEscape, outside: options.closeOnOutsideClick },
    setVisible(show) {
      element.hidden = !show;
      anchor.setAttribute('aria-expanded', String(show));
    },
  });
  if (options.toggleOnClick) anchor.addEventListener('click', binding.toggle, { signal: events.signal });
  return {
    ...binding,
    dispose() {
      if (events.signal.aborted) return;
      events.abort();
      binding.dispose();
      attrs.forEach((name, i) => {
        const value = previous[i];
        if (value == null) anchor.removeAttribute(name);
        else anchor.setAttribute(name, value);
      });
    },
  };
}
