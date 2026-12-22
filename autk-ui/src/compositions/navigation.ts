import { button, rowAction } from '../components/actions';
import { bindDismissal } from '../interaction/dismissal';
import { node, stack, type LayoutChild } from '../layout/composition';

export interface NavView {
  title: string;
  content: LayoutChild;
  /** Called after a pushed view is popped by Back, Escape, or a programmatic back(). */
  onBack?: () => void;
}

/** Keep mounted views and their form controls intact while navigating within a panel. */
export function navStack(root: NavView) {
  const { element } = stack([]);
  element.classList.add('autk-nav-stack');
  function frame(view: NavView, previous?: NavView) {
    const backButton = previous && button({ label: previous.title, className: 'autk-back', onClick: back });
    const page = stack(backButton ? [backButton, view.content] : [view.content]).element;
    page.setAttribute('role', 'group');
    page.setAttribute('aria-label', view.title);
    page.tabIndex = -1;
    element.append(page);
    return { view, page, backButton, focus: null as HTMLElement | null, scroll: 0 };
  }
  const pages = [frame(root)];
  const current = () => pages[pages.length - 1];
  function scrollHost() {
    for (let host = element.parentElement; host; host = host.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(host).overflowY)) return host;
    }
    return element;
  }
  function push(view: NavView, trigger?: HTMLElement) {
    if (pages.some((entry) => node(entry.view.content) === node(view.content)))
      throw new Error('This view is already in the navigation stack');
    const last = current();
    const active = element.ownerDocument.activeElement;
    last.focus = trigger ?? (active instanceof HTMLElement && last.page.contains(active) ? active : null);
    const host = scrollHost();
    last.scroll = host.scrollTop;
    last.page.hidden = true;
    const next = frame(view, last.view);
    pages.push(next);
    host.scrollTop = 0;
    next.backButton?.element.focus({ preventScroll: true });
  }
  function back() {
    if (pages.length === 1) return;
    const last = pages.pop()!;
    last.backButton?.dispose();
    last.page.remove();
    const previous = current();
    previous.page.hidden = false;
    scrollHost().scrollTop = previous.scroll;
    const target = previous.focus;
    (target?.isConnected && !target.matches(':disabled') ? target : previous.page).focus({ preventScroll: true });
    last.view.onBack?.();
  }
  const release = bindDismissal(element, { scoped: true, escape: () => pages.length > 1, dismiss: back });
  return {
    element,
    push,
    back,
    depth: () => pages.length,
    dispose() {
      release();
      for (const page of pages) page.backButton?.dispose();
    },
  };
}

/** One named destination with a compact entry row and a way back. */
export function navDetail(options: NavView & { label: string; detail?: string; backLabel?: string }) {
  const entry = rowAction({
    label: options.label,
    detail: options.detail ?? '',
    className: 'autk-forward',
    onClick: open,
  });
  const navigation = navStack({ title: options.backLabel ?? 'Back', content: entry });
  function open() {
    if (navigation.depth() === 1) navigation.push(options, entry.element);
  }
  return {
    element: navigation.element,
    trigger: entry.element,
    open,
    back: navigation.back,
    dispose() {
      entry.dispose();
      navigation.dispose();
    },
  };
}
