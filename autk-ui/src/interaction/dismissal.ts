type Policy = boolean | (() => boolean);
export interface DismissalOptions {
  anchor?: HTMLElement;
  /** Keep Escape local to this element and trigger, without blocking the rest of the page. */
  scoped?: boolean;
  escape?: Policy;
  outside?: Policy;
  dismiss(reason: 'escape' | 'outside'): void;
}

const layers = new WeakMap<Document, HTMLElement[]>();
const handled = new WeakSet<Event>();
const enabled = (policy: Policy = true) => (typeof policy === 'function' ? policy() : policy);

/** Register while visible. Only the most recently opened layer handles a given event. */
export function bindDismissal(element: HTMLElement, options: DismissalOptions) {
  const doc = element.ownerDocument ?? document;
  const stack = layers.get(doc) ?? [];
  layers.set(doc, stack);
  if (!options.scoped) stack.push(element);
  const events = new AbortController();
  const { signal } = events;
  function active(event: Event) {
    if (handled.has(event) || event.defaultPrevented) return false;
    if (!options.scoped) return stack.at(-1) === element;
    const target = event.target as Node;
    return (
      (!stack.length || stack.at(-1)?.contains(element)) &&
      (element.contains(target) || options.anchor?.contains(target))
    );
  }
  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !active(event) || !enabled(options.escape)) return;
    // The browser owns dismissal of an open select, including when an option has focus.
    if ((event.target as Element | null)?.closest?.(':is(select:open)')) return;
    handled.add(event);
    event.preventDefault();
    options.dismiss('escape');
  }
  if (options.scoped) {
    element.addEventListener('keydown', onKey, { signal });
    options.anchor?.addEventListener('keydown', onKey, { signal });
  } else doc.addEventListener('keydown', onKey, { signal });
  if (!options.scoped)
    doc.addEventListener(
      'pointerdown',
      (event) => {
        const target = event.target as Node;
        if (!active(event) || element.contains(target) || options.anchor?.contains(target) || !enabled(options.outside))
          return;
        handled.add(event);
        options.dismiss('outside');
      },
      { signal },
    );
  return () => {
    if (signal.aborted) return;
    events.abort();
    if (!options.scoped) stack.splice(stack.lastIndexOf(element), 1);
  };
}
