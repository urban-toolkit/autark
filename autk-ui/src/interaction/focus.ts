const focusable =
  'a[href], area[href], button, input:not([type="hidden"]), select, textarea, [tabindex], [contenteditable="true"]';
const traps = new WeakMap<Document, HTMLElement[]>();

/** Move focus inside a mounted dialog, wrap Tab, then restore focus when released. */
export function trapFocus(element: HTMLElement, initial?: HTMLElement, options: { restore?: boolean } = {}) {
  const doc = element.ownerDocument ?? document;
  const previous = doc.activeElement as HTMLElement | null;
  const stack = traps.get(doc) ?? [];
  traps.set(doc, stack);
  stack.push(element);
  const top = () => stack.at(-1) === element;
  const events = new AbortController();
  const targets = () =>
    Array.from(element.querySelectorAll<HTMLElement>(focusable)).filter(
      (el) =>
        !el.hidden &&
        !el.inert &&
        el.tabIndex !== -1 &&
        !el.matches?.(':disabled') &&
        !el.closest?.('[hidden], [inert]') &&
        (!el.getClientRects || el.getClientRects().length > 0),
    );
  const fallback = element.getAttribute('tabindex') == null;
  if (fallback) element.setAttribute('tabindex', '-1');
  const enter = () => {
    if (top() && element.isConnected) (initial ?? targets()[0] ?? element).focus();
  };
  if (element.isConnected) enter();
  else queueMicrotask(enter);
  doc.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Tab' || !top() || event.defaultPrevented) return;
      const items = targets();
      const active = doc.activeElement as HTMLElement;
      if (!items.includes(active) || active === (event.shiftKey ? items[0] : items.at(-1))) {
        event.preventDefault();
        ((event.shiftKey ? items.at(-1) : items[0]) ?? element).focus();
      }
    },
    { signal: events.signal },
  );
  return () => {
    if (events.signal.aborted) return;
    events.abort();
    const restore = top();
    stack.splice(stack.lastIndexOf(element), 1);
    if (fallback) element.removeAttribute('tabindex');
    if (restore && options.restore !== false && previous?.isConnected) previous.focus?.();
  };
}
