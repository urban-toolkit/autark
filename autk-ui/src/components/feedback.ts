import { node, type LayoutChild } from '../layout/composition';
// Shared feedback primitives (loading overlay, progress banner, contextual guide bar, and error toast).
// All primitives are container-scoped by default so multiple views can coexist cleanly.

/** Options of `loadingOverlay()`. */
export interface LoadingOverlayOptions {
  /** Heading shown inside the loading card (e.g. `"Preparing Manhattan"`). */
  title: string;
  /** Cover the entire viewport (`position: fixed`) instead of the host container (default: `false`). */
  fullViewport?: boolean;
}

/**
 * Startup loading overlay with a top-anchored spinner (so wrapping messages never shift the spinner)
 * and an inline error state.
 */
export function loadingOverlay(options: LoadingOverlayOptions) {
  const element = document.createElement('div');
  element.className = 'autk-loading-overlay';
  element.setAttribute('role', 'status');
  element.setAttribute('aria-live', 'polite');
  if (options.fullViewport) element.setAttribute('data-full-viewport', 'true');

  const box = document.createElement('div');
  box.className = 'autk-loading-box';

  const spinner = document.createElement('div');
  spinner.className = 'autk-loading-spinner';
  spinner.setAttribute('aria-hidden', 'true');

  const titleEl = document.createElement('h2');
  titleEl.className = 'autk-loading-title';
  titleEl.textContent = options.title;

  const textEl = document.createElement('p');
  textEl.className = 'autk-loading-text';

  const noteEl = document.createElement('p');
  noteEl.className = 'autk-loading-note';

  box.append(spinner, titleEl, textEl, noteEl);
  element.append(box);

  return {
    element,
    setState(message: string, note = '') {
      element.removeAttribute('data-error');
      titleEl.textContent = options.title;
      textEl.textContent = message;
      noteEl.textContent = note;
    },
    showError(message: string, note = 'Please reload the page and try again.') {
      element.hidden = false;
      element.setAttribute('data-error', 'true');
      titleEl.textContent = 'Loading Error';
      textEl.textContent = message;
      noteEl.textContent = note;
    },
    hide() {
      element.hidden = true;
    },
    show() {
      element.hidden = false;
    },
    dispose() {
      element.remove();
    },
  };
}

/** Options of `progressBanner()`. */
export interface ProgressBannerOptions {
  /** Invoked when the user clicks Cancel. Callers own hiding the banner and canceling async work. */
  onCancel?: () => void;
  /** Label for the cancel button (default: `"Cancel"`). */
  cancelLabel?: string;
}

/**
 * Floating frosted progress banner with a spinner, status text, and optional Cancel button.
 * The caller owns visibility on start, cancel, completion, and error.
 */
export function progressBanner(options: ProgressBannerOptions = {}) {
  const element = document.createElement('div');
  element.className = 'autk-progress-banner';
  element.setAttribute('role', 'status');
  element.setAttribute('aria-live', 'polite');
  element.hidden = true;

  const spinner = document.createElement('span');
  spinner.className = 'autk-progress-spinner';
  spinner.setAttribute('aria-hidden', 'true');

  const textEl = document.createElement('span');
  element.append(spinner, textEl);

  const events = new AbortController();
  let cancelButton: HTMLButtonElement | undefined;
  if (options.onCancel) {
    cancelButton = document.createElement('button');
    cancelButton.type = 'button';
    cancelButton.className = 'autk-btn autk-btn-danger';
    cancelButton.textContent = options.cancelLabel ?? 'Cancel';
    cancelButton.addEventListener('click', () => options.onCancel?.(), { signal: events.signal });
    element.append(cancelButton);
  }

  return {
    element,
    cancelButton,
    show(message: string) {
      textEl.textContent = message;
      element.hidden = false;
    },
    setMessage(message: string) {
      textEl.textContent = message;
    },
    hide() {
      element.hidden = true;
    },
    dispose() {
      events.abort();
      element.remove();
    },
  };
}

/** Options of `guideBar()`. */
export interface GuideBarOptions {
  /** Default guidance text shown when no temporary tool hint is active. */
  defaultText: string;
}

/**
 * High-contrast dark contextual guide bar for stage instructions and active map tool hints.
 */
export function guideBar(options: GuideBarOptions) {
  let defaultText = options.defaultText;
  const element = document.createElement('div');
  element.className = 'autk-guide-bar';
  element.setAttribute('role', 'status');
  element.setAttribute('aria-live', 'polite');
  element.textContent = defaultText;

  return {
    element,
    setDefault(message: string) {
      defaultText = message;
      element.textContent = message;
    },
    setHint(message: string) {
      element.textContent = message;
    },
    reset() {
      element.textContent = defaultText;
    },
    dispose() {
      element.remove();
    },
  };
}

/**
 * Non-blocking alert toast for interaction errors so retry controls remain accessible.
 */
export function errorToast() {
  const element = document.createElement('div');
  element.className = 'autk-error-toast';
  element.setAttribute('role', 'alert');
  element.hidden = true;

  return {
    element,
    show(error: unknown) {
      element.textContent = error instanceof Error ? error.message : String(error);
      element.hidden = false;
    },
    clear() {
      element.hidden = true;
      element.textContent = '';
    },
    dispose() {
      element.remove();
    },
  };
}

/** Inline feedback. Only errors interrupt a screen reader. */
export function alert(options: { message: string; tone?: 'error' | 'info' | 'success' }) {
  const element = document.createElement('p');
  element.className = 'autk-alert';
  const tone = options.tone ?? 'info';
  element.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  element.setAttribute('data-tone', tone);
  element.textContent = options.message;
  return { element };
}

/** Explain why a view is empty and optionally offer a next action. */
export function emptyState(options: { title: string; hint?: string; action?: LayoutChild }) {
  const element = document.createElement('div');
  element.className = 'autk-empty autk-note';
  const title = document.createElement('strong');
  title.textContent = options.title;
  element.append(title);
  if (options.hint) {
    const hint = document.createElement('span');
    hint.textContent = options.hint;
    element.append(hint);
  }
  if (options.action) element.append(node(options.action));
  return { element, title };
}
