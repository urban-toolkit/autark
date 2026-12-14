import type { Choices, Fields, HistoryMode } from './choices';

// Keeping a state model and the page's URL in step, so a view can be shared as a link and Back and Forward move
// through the user's steps.

/** Minimal browser surface required by `bindUrl`; satisfied by `window` without requiring DOM typings. */
export interface UrlBrowser {
  readonly location: { readonly href: string };
  readonly history: {
    readonly state: unknown;
    pushState(data: unknown, unused: string, url?: string | URL | null): void;
    replaceState(data: unknown, unused: string, url?: string | URL | null): void;
  };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** Options of `bindUrl`. */
export interface UrlOptions {
  /**
   * Where the parameters live: `search` (`?mode=2d`, the default) or `hash` (`#mode=2d`). The hash never reaches the
   * server, so it suits static hosting. Parameters the model doesn't own, and the other part of the URL, are kept.
   * When using `hash`, avoid combining with client-side routers or anchor links that overwrite `location.hash`.
   */
  part?: 'search' | 'hash';
  /** The history mode of changes that don't name one (default `replace`). See `ChangeOptions.history`. */
  history?: HistoryMode;
}

function defaultBrowser(): UrlBrowser {
  const win = (globalThis as { window?: UrlBrowser }).window;
  if (!win?.location || !win?.history) {
    throw new Error('bindUrl requires a browser window (pass a custom browser object outside a browser environment).');
  }
  return win;
}

/**
 * Keep the URL and a state model in step, both ways:
 *
 * - Right away, the model is set from the current URL, and the URL is rewritten in the model's own form (defaults
 *   filled in, malformed values fixed) without adding a history entry.
 * - A model change writes the URL. Changes in one turn of the event loop make one write, at the next microtask; it
 *   adds a history entry if any of them asked for `push`.
 * - Back, Forward and a hash edited by hand set the model from the URL, as one change with source `'url'`.
 *
 * Push discrete actions (picking a point, choosing a scenario) and replace continuous ones (camera, sliders).
 *
 * @param browser The window to bind; defaults to `window` at call time. Tests may pass a stand-in `UrlBrowser`.
 * @returns The function that unbinds: the model and URL stop following each other.
 */
export function bindUrl<F extends Fields>(
  settings: Choices<F>,
  { part = 'search', history = 'replace' }: UrlOptions = {},
  browser: UrlBrowser = defaultBrowser(),
): () => void {
  const paramsFor = (url: URL) => (part === 'hash' ? new URLSearchParams(url.hash.slice(1)) : url.searchParams);

  function write(mode: HistoryMode, snapshot = settings.value) {
    const url = new URL(browser.location.href);
    const params = paramsFor(url);
    let changed = false;
    for (const [key, field] of Object.entries(settings.fields)) {
      const text = field.format(snapshot[key]);
      const current = params.getAll(key);
      if (text === null) {
        if (!current.length) continue;
        params.delete(key);
      } else {
        if (current.length === 1 && current[0] === text) continue;
        params.set(key, text);
      }
      changed = true;
    }
    if (!changed) return;
    if (part === 'hash') url.hash = params.toString().replaceAll('%2C', ',');
    const method = mode === 'push' ? 'pushState' : 'replaceState';
    browser.history[method](browser.history.state, '', url);
  }

  let restoring = false;
  let pending: { mode: HistoryMode } | undefined;

  function restore() {
    pending = undefined;
    restoring = true;
    try {
      settings.restore(paramsFor(new URL(browser.location.href)), { source: 'url' });
      write('replace');
    } finally {
      restoring = false;
    }
  }

  restore();
  const off = settings.onChange((_next, _previous, options) => {
    if (restoring) return;
    const mode = options.history ?? history;
    if (pending) {
      if (mode === 'push') pending.mode = mode;
      return;
    }
    const entry = { mode };
    pending = entry;
    queueMicrotask(() => {
      if (pending !== entry) return;
      pending = undefined;
      write(entry.mode);
    });
  });

  browser.addEventListener('popstate', restore);
  if (part === 'hash') browser.addEventListener('hashchange', restore);
  return () => {
    pending = undefined;
    off();
    browser.removeEventListener('popstate', restore);
    if (part === 'hash') browser.removeEventListener('hashchange', restore);
  };
}
