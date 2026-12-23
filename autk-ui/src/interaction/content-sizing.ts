/** Identify a view independently of the data it displays. */
export interface ContentSizing {
  /** Opt into browser storage with a stable, application-scoped name. Otherwise sizes live with the binding. */
  sizeKey?: string;
  /** Override the default identity derived from visible tab panels, data-autk-view markers and open details. */
  contentKey?: () => string;
}

function visibleView(root: HTMLElement) {
  const parts: string[] = [];
  const views = root.querySelectorAll<HTMLElement>('[role="tabpanel"], [data-autk-view], details');
  views.forEach((element, index) => {
    if (element.closest('[hidden]') || element.parentElement?.closest('details:not([open])')) return;
    if (element.matches('details:not([open])')) return;
    parts.push(element.dataset.autkView || element.id || String(index));
  });
  return JSON.stringify([root.dataset.autkView, ...parts]);
}

/** Only explicit edits change preferences. Layout measurements never become saved sizes. */
export function contentSizes({ sizeKey, contentKey }: ContentSizing = {}) {
  const sizes = new Map<string, number | undefined>();
  let view: string | undefined;
  let refreshView: (() => void) | undefined;

  function read(key: string, axis: 'width' | 'height') {
    if (sizes.has(key)) return sizes.get(key);
    let value: number | undefined;
    if (sizeKey) {
      try {
        const saved = JSON.parse(localStorage.getItem(sizeKey + '.' + key) ?? '{}')?.[axis];
        if (Number.isFinite(saved) && saved > 0) value = saved;
      } catch {
        /* Storage may be blocked or malformed. */
      }
    }
    sizes.set(key, value);
    return value;
  }

  function save(key: string, axis: 'width' | 'height', value?: number) {
    if (sizes.get(key) === value) return;
    sizes.set(key, value);
    if (!sizeKey) return;
    try {
      const name = sizeKey + '.' + key;
      if (value === undefined) localStorage.removeItem(name);
      else localStorage.setItem(name, JSON.stringify({ [axis]: value }));
    } catch {
      /* Keep the in-memory preference. */
    }
  }

  return {
    width: () => read('width', 'width'),
    saveWidth: (value?: number) => save('width', 'width', value),
    saveHeight(value?: number) {
      // A caller can switch tabs and resize before the mutation observer runs.
      refreshView?.();
      if (view !== undefined) save(view, 'height', value);
    },
    /** Observe logical view changes, including content replaced inside the same tab. */
    bind(root: HTMLElement, restore: (height?: number) => void) {
      const current = () => 'height.' + (contentKey ? contentKey() : visibleView(root));
      const sync = () => {
        const next = current();
        if (next === view) return;
        const first = view === undefined;
        view = next;
        const height = read(view, 'height');
        if (!first || height !== undefined) restore(height);
      };
      sync();
      const observer = new MutationObserver(sync);
      refreshView = () => {
        if (observer.takeRecords().length) view = current();
      };
      observer.observe(root, {
        subtree: true,
        childList: true,
        attributeFilter: ['hidden', 'open', 'role', 'data-autk-view'],
      });
      return () => {
        observer.disconnect();
        refreshView = undefined;
      };
    },
  };
}
