export type PopoverPlacement = `${'top' | 'bottom' | 'left' | 'right'}-${'start' | 'end'}`;
export interface AnchorOptions {
  placement?: PopoverPlacement;
  offsetPx?: number;
  /** Flip to the opposite side if it has more space. */
  flip?: boolean;
}

/** Position an absolute child inside its host, or a fixed layer inside the viewport. */
export function positionAnchored(element: HTMLElement, anchor: HTMLElement, options: AnchorOptions = {}) {
  const doc = element.ownerDocument ?? document;
  const host = element.offsetParent as HTMLElement | null;
  const bounds = host?.getBoundingClientRect();
  const left = (bounds?.left ?? 0) + (host?.clientLeft ?? 0);
  const top = (bounds?.top ?? 0) + (host?.clientTop ?? 0);
  const width = host?.clientWidth ?? doc.documentElement.clientWidth;
  const height = host?.clientHeight ?? doc.documentElement.clientHeight;
  const rect = anchor.getBoundingClientRect();
  const [side, alignment] = (options.placement ?? 'bottom-end').split('-');
  const gap = options.offsetPx ?? 8;
  const vertical = side === 'top' || side === 'bottom';
  const end = alignment === 'end';
  const clamp = (value: number, max: number) => Math.max(8, Math.min(max - 8, value));
  function coordinate(start: number, finish: number, size: number, limit: number, main: boolean) {
    if (!main) return clamp(end ? finish - size : start, limit - size);
    let before = side === 'top' || side === 'left';
    const space = before ? start : limit - finish;
    const opposite = before ? limit - finish : start;
    if (options.flip !== false && space < size + gap + 8 && opposite > space) before = !before;
    return clamp(before ? start - gap - size : finish + gap, limit - size);
  }
  const x = coordinate(rect.left - left, rect.right - left, element.offsetWidth, width, !vertical);
  const y = coordinate(rect.top - top, rect.bottom - top, element.offsetHeight, height, vertical);
  element.style.left = Math.round(x + (host?.scrollLeft ?? 0)) + 'px';
  element.style.top = Math.round(y + (host?.scrollTop ?? 0)) + 'px';
}

/** Follow an anchor during scrolling, viewport changes and content resizing. */
export function bindPosition(element: HTMLElement, anchor: HTMLElement, options: AnchorOptions = {}) {
  const update = () => {
    if (element.isConnected && anchor.isConnected) positionAnchored(element, anchor, options);
  };
  const events = new AbortController();
  const win = element.ownerDocument?.defaultView;
  win?.addEventListener('resize', update, { signal: events.signal });
  win?.addEventListener('scroll', update, { signal: events.signal, capture: true });
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
  observer?.observe(element);
  observer?.observe(anchor);
  if (element.offsetParent) observer?.observe(element.offsetParent);
  update();
  return () => {
    events.abort();
    observer?.disconnect();
  };
}
