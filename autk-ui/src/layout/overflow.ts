import { bindPopover } from '../interaction/overlays';
import { bindResponsive } from './responsive';

export interface OverflowOptions {
  /** Direct children in display order. Higher priority items stay visible longer. */
  items: readonly { element: HTMLElement; priority?: number }[];
  label?: string;
}

/** Move the original controls into a keyboard-accessible overflow dialog as space runs out. */
export function bindOverflow(element: HTMLElement, options: OverflowOptions) {
  const doc = element.ownerDocument;
  const label = options.label ?? 'More options';
  const more = doc.createElement('button');
  more.className = 'autk-btn autk-more';
  more.type = 'button';
  more.setAttribute('aria-label', label);
  more.textContent = '•••';
  const popup = doc.createElement('div');
  popup.className = 'autk-popover autk-overflow-body';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', label);
  const entries = options.items.map(({ element: node, priority = 0 }) => {
    if (node.parentElement !== element || !Number.isFinite(priority))
      throw new RangeError('Expected a toolbar child and a finite priority');
    return { node, priority, marker: doc.createComment('toolbar'), width: 0 };
  });
  for (const { marker, node } of entries) node.before(marker);
  element.setAttribute('data-autk-overflow', '');
  element.append(more, popup);
  const binding = bindPopover(popup, { anchor: more, topLayer: true, toggleOnClick: true });
  let moreWidth = 0;
  function update() {
    if (!element.isConnected || !element.clientWidth) return;
    const style = getComputedStyle(element);
    const gap = parseFloat(style.columnGap) || 0;
    const room = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    if (!more.hidden) moreWidth = more.offsetWidth;
    const visible = entries.filter(({ node }) => !node.hidden);
    let total = Math.max(0, visible.length - 1) * gap;
    for (const entry of visible) {
      if (entry.node.parentElement === element) entry.width = entry.node.getBoundingClientRect().width;
      total += entry.width;
    }
    const moved = new Set<HTMLElement>();
    if (total > room + 0.5) {
      total += moreWidth + gap;
      for (const entry of [...visible].reverse().sort((a, b) => a.priority - b.priority)) {
        moved.add(entry.node);
        total -= entry.width + gap;
        if (total <= room + 0.5) break;
      }
    }
    const focused = doc.activeElement as HTMLElement | null;
    const wasInside = popup.contains(focused);
    let at = 0;
    for (const { node, marker } of entries) {
      if (moved.has(node)) {
        if (popup.children[at] !== node) popup.insertBefore(node, popup.children[at] ?? null);
        at++;
      } else if (node.parentElement !== element) marker.after(node);
    }
    if (!moved.size) binding.close();
    more.hidden = !moved.size;
    if (focused && popup.contains(focused) && !binding.isOpen()) more.focus();
    else if (focused && wasInside && !popup.contains(focused) && !focused.closest('[hidden]')) focused.focus();
    else if (focused === more && more.hidden) {
      Array.from(element.querySelectorAll<HTMLElement>('button:enabled,select:enabled,input:enabled'))
        .find((node) => node.getClientRects().length)
        ?.focus();
    }
  }
  const stop = bindResponsive(
    element,
    update,
    entries.map((entry) => entry.node),
  );
  const changes = new MutationObserver(update);
  for (const { node } of entries) changes.observe(node, { attributes: true, attributeFilter: ['hidden'] });
  return () => {
    changes.disconnect();
    stop();
    binding.dispose();
    for (const { marker, node } of entries) {
      if (node.parentElement === popup) marker.after(node);
      marker.remove();
    }
    element.removeAttribute('data-autk-overflow');
    more.remove();
    popup.remove();
  };
}
