import { observeContainer, validateSize } from '../layout/responsive';
import { sizeState } from './sizing';
import { bindResize } from './resize';
import { bindOverlay } from './overlay';

export interface DrawerBindingOptions {
  element: HTMLElement;
  closeButton: HTMLButtonElement;
  trigger?: HTMLButtonElement;
  open?: boolean;
  /** Switch to a bottom sheet in narrow portrait hosts. Heights are fractions of the host. */
  adaptive?: boolean | { below?: number; container?: HTMLElement; snapPoints?: readonly number[]; initial?: number };
  /** Allow resizing the drawer from its inner edge in side mode. */
  resizable?: boolean;
  /** User-requested side width or sheet height, in pixels. */
  onSizeChange?: (pixels: number) => void;
  /** Enable scoped Escape dismissal, optionally deferring to another active tool. */
  escape?: boolean | (() => boolean);
  onOpenChange?: (open: boolean) => void;
}

let drawerId = 0;

function adaptDrawer(options: DrawerBindingOptions, side: ReturnType<typeof sizeState>) {
  if (!options.adaptive && !options.resizable) return () => {};
  const { element } = options;
  const config = typeof options.adaptive === 'object' ? options.adaptive : {};
  const {
    below = 680,
    snapPoints = [0.22, 0.45, 0.85],
    initial = snapPoints[Math.floor(snapPoints.length / 2)],
  } = config;
  validateSize(below);
  if (!snapPoints.includes(initial)) throw new RangeError('Expected a sheet stop for the initial height');
  const bottom = sizeState({ snapPoints, onSizeChange: options.onSizeChange });
  const handle = element.ownerDocument.createElement('div');
  handle.className = 'autk-resize-handle';
  element.prepend(handle);
  let width = 0,
    height = 0;
  let resizedSide = false;
  let sheet: boolean | undefined;
  let resize: ReturnType<typeof bindResize> | undefined;
  const original = element.style.getPropertyValue('--autk-drawer-width');
  const sheetRange = () => ({
    available: height,
    min: height * snapPoints[0],
    max: height * snapPoints[snapPoints.length - 1],
    value: height * initial,
  });
  const sideRange = () => {
    const max = Math.max(1, width - 20);
    return { available: width, min: Math.min(240, max), max, value: element.offsetWidth || 360 };
  };
  const paint = () => {
    element.style.setProperty('--autk-sheet-height', Math.round(bottom.bounds(sheetRange()).value) + 'px');
    element.style.setProperty(
      '--autk-drawer-width',
      !sheet && resizedSide ? side.bounds(sideRange()).value + 'px' : original,
    );
  };
  const stop = observeContainer(element, config.container, (host) => {
    if (!host.width || !host.height) return;
    width = host.width;
    height = host.height;
    const next = !!options.adaptive && width < below && height >= width;
    if (sheet !== next) {
      resize?.dispose();
      resize = undefined;
      sheet = next;
      element.toggleAttribute('data-sheet', sheet);
      const edge = sheet ? 'top' : element.dataset.side === 'left' ? 'right' : 'left';
      handle.dataset.edge = edge;
      handle.hidden = !sheet && !options.resizable;
      if (!handle.hidden)
        resize = bindResize(handle, {
          edge,
          bounds: () => (sheet ? bottom.bounds(sheetRange()) : side.bounds(sideRange())),
          label: 'Resize ' + (element.getAttribute('aria-label') || 'panel'),
          onResize(value) {
            if (sheet) bottom.resize(value, sheetRange());
            else {
              resizedSide = true;
              side.resize(value, sideRange());
            }
            paint();
          },
        });
    }
    paint();
    resize?.sync();
  });
  const sizes = new ResizeObserver(() => resize?.sync());
  sizes.observe(element);
  return () => {
    stop();
    sizes.disconnect();
    resize?.dispose();
    handle.remove();
    element.removeAttribute('data-sheet');
    element.style.removeProperty('--autk-sheet-height');
    element.style.setProperty('--autk-drawer-width', original);
  };
}

/** Bind an existing nonmodal drawer without moving its content. */
export function bindDrawer(options: DrawerBindingOptions) {
  const { element, closeButton, trigger } = options;
  const side = sizeState({
    onSizeChange: options.onSizeChange,
    onCollapsedChange(collapsed) {
      element.setAttribute('data-open', String(!collapsed));
      element.setAttribute('aria-hidden', String(collapsed));
      element.inert = collapsed;
      trigger?.setAttribute('aria-expanded', String(!collapsed));
    },
  });
  const releaseLayout = adaptDrawer(options, side);
  const events = new AbortController();
  const { signal } = events;
  const controls = trigger?.getAttribute('aria-controls');
  const expanded = trigger?.getAttribute('aria-expanded');
  if (trigger) {
    element.id ||= 'autk-drawer-' + ++drawerId;
    trigger.setAttribute('aria-controls', element.id);
  }
  const binding = bindOverlay({
    element,
    trigger,
    open: options.open,
    onOpenChange: options.onOpenChange,
    focus: { initial: false },
    dismiss: { scoped: true, escape: options.escape ?? false, outside: false },
    setVisible: (open) => side.setCollapsed(!open),
  });
  closeButton.addEventListener('click', binding.close, { signal });
  trigger?.addEventListener('click', binding.toggle, { signal });
  return {
    ...binding,
    dispose() {
      if (signal.aborted) return;
      events.abort();
      binding.dispose();
      releaseLayout();
      if (controls == null) trigger?.removeAttribute('aria-controls');
      else trigger?.setAttribute('aria-controls', controls);
      if (expanded == null) trigger?.removeAttribute('aria-expanded');
      else trigger?.setAttribute('aria-expanded', expanded);
    },
  };
}
